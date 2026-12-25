import { BadRequestException, ForbiddenException } from "@nestjs/common";
import { PrismaService } from "../../prisma/prisma.service";
export const defaults = { remind: 1, staff: 3, replace: 5 };
export function timing(b: Record<string, unknown>) {
  const { remind, staff, replace } = b;
  if (
    typeof remind !== "number" ||
    typeof staff !== "number" ||
    typeof replace !== "number" ||
    ![remind, staff, replace].every(Number.isInteger) ||
    remind < 1 ||
    replace > 120 ||
    remind > staff ||
    staff > replace
  )
    throw new BadRequestException("请依次设置1至120分钟的提醒、介入和重选时间");
  return { remind, staff, replace };
}
export async function settings(db: PrismaService) {
  const entry = await db.clubConfig.findUnique({ where: { id: "dispatch" } });
  return entry ? timing(entry.rules as Record<string, unknown>) : defaults;
}
export async function conversation(db: PrismaService, orderId: string, uid: string, body?: string) {
  return db.$transaction(async (tx) => {
    const o = await tx.bizOrder.findUnique({ where: { id: orderId } });
    if (!o?.assignedWorkerId || !uid || (o.userId !== uid && o.assignedWorkerId !== uid))
      throw new ForbiddenException("无权访问留言");
    const workerId = o.assignedWorkerId;
    if (
      uid === workerId &&
      !(await tx.workerAccount.count({
        where: { userId: uid, status: "active", joinStatus: "approved" }
      }))
    )
      throw new ForbiddenException();
    if (body !== undefined) {
      if (
        !["pendingTake", "serving", "pendingDone"].includes(o.status) ||
        o.refundStatus === "pending" ||
        !body.trim() ||
        body.length > 500
      )
        throw new BadRequestException("当前不能留言");
      const recipient = workerId === uid ? o.userId : workerId;
      if (recipient)
        await tx.opsEvent.create({
          data: {
            userId: recipient,
            side: workerId === uid ? "user" : "worker",
            category: "note",
            target: orderId,
            title: o.serviceTitle.slice(0, 80) + " · 收到订单留言"
          }
        });
      await tx.serviceNote.create({ data: { orderId, workerId, author: uid, body: body.trim() } });
    }
    const messages = await tx.serviceNote.findMany({
      where: { orderId, workerId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 60
    });
    return messages
      .reverse()
      .map((m) => ({ mine: m.author === uid, body: m.body, time: m.createdAt }));
  });
}
export async function activity(db: PrismaService, ids: string[]) {
  const [active, response] = await Promise.all([
    db.bizOrder.findMany({
      where: {
        assignedWorkerId: { in: ids },
        status: { in: ["pendingTake", "serving"] },
        refundStatus: { in: ["none", "rejected"] }
      },
      select: { assignedWorkerId: true, status: true }
    }),
    db.bizOrder.findMany({
      where: { assignedWorkerId: { in: ids }, startedAt: { not: null }, waitSince: { not: null } },
      select: { assignedWorkerId: true, waitSince: true, startedAt: true },
      orderBy: { startedAt: "desc" },
      take: 500
    })
  ]);
  return (id: string) => {
    const jobs = active.filter((a) => a.assignedWorkerId === id);
    const times = response
      .filter((a) => a.assignedWorkerId === id)
      .map((a) => a.startedAt!.getTime() - a.waitSince!.getTime())
      .filter((t) => t >= 0);
    return {
      busy: jobs.some((j) => j.status === "serving") ? "服务中" : jobs.length ? "待接单" : "",
      average: times.length
        ? Math.ceil(times.reduce((a, b) => a + b, 0) / times.length / 60000)
        : null
    };
  };
}
