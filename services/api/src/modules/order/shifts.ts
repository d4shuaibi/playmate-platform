import { Prisma } from "@prisma/client";
import { BizOrder } from "@prisma/client";
import { ConflictException } from "@nestjs/common";
import { chinaDay, orderShare } from "../worker/worker-ledger";
import { clock, notify } from "./ops";
import { PrismaService } from "../../prisma/prisma.service";
export type Shift = {
  days?: number[];
  start?: number;
  end?: number;
  leave?: boolean;
  noBooking?: boolean;
  finish?: boolean;
  products?: string[];
  free?: string;
};
export function canReceive(value: unknown, product?: string | null, at?: Date | null) {
  const s = (value || {}) as Shift;
  const d = new Date(+(at || new Date()) + 28800000);
  return (
    !s.leave &&
    !s.finish &&
    !(at && s.noBooking) &&
    (!s.days?.length || s.days.includes(d.getUTCDay())) &&
    d.getUTCHours() >= (s.start ?? 0) &&
    d.getUTCHours() < (s.end ?? 24) &&
    (!product || !s.products?.length || s.products.includes(product))
  );
}
export function windowOf(r: Parameters<typeof clock>[0] & Pick<BizOrder, "appointment">) {
  const start = r.startedAt ? Date.now() : +(r.appointment || new Date());
  const duration = r.durationMin ? Math.max(0, r.durationMin * 60000 - clock(r).elapsed) : null;
  return { start, end: duration === null || r.pausedAt ? null : start + duration };
}
export async function workStats(db: PrismaService, userId: string) {
  const now = Date.now(),
    today = chinaDay(now),
    from = new Date(chinaDay(now - 29 * 86400000) + "T00:00:00+08:00");
  const [w, live, done, clients, pay, assigned, all, recent, accepted] = await Promise.all([
    db.workerAccount.findUniqueOrThrow({
      where: { userId },
      include: {
        services: {
          include: {
            product: {
              select: {
                id: true,
                name: true,
                status: true,
                category: { select: { disabled: true } }
              }
            }
          }
        },
        publicProfile: true
      }
    }),
    db.bizOrder.findMany({
      where: {
        assignedWorkerId: userId,
        status: { in: ["pendingTake", "serving", "pendingDone"] }
      },
      orderBy: { appointment: "asc" }
    }),
    db.bizOrder.findMany({
      where: {
        assignedWorkerId: userId,
        status: "done",
        completedAt: { gte: from.toISOString() },
        refundStatus: { in: ["none", "rejected"] }
      },
      select: {
        startedAt: true,
        submittedAt: true,
        pausedMs: true,
        carriedMs: true,
        completedAt: true
      }
    }),
    db.bizOrder.groupBy({
      by: ["userId"],
      where: {
        assignedWorkerId: userId,
        status: "done",
        refundStatus: { in: ["none", "rejected"] }
      },
      _count: { _all: true }
    }),
    db.workerCredit.findMany({
      where: { userId, state: "valid", createdAt: { gte: from } },
      select: { createdAt: true, gross: true, fee: true }
    }),
    db.opsEvent.count({
      where: {
        userId,
        side: "worker",
        category: "assignment",
        createdAt: { gte: new Date(today + "T00:00:00+08:00") }
      }
    }),
    db.product.findMany({
      where: { status: "enabled", category: { disabled: false } },
      select: { id: true, name: true }
    }),
    db.opsEvent.count({
      where: { userId, side: "worker", category: "assignment", createdAt: { gte: from } }
    }),
    db.operationsAudit.count({ where: { actor: userId, kind: "taken", createdAt: { gte: from } } })
  ]);
  const products = w.services
    .filter((c) => c.product.status === "enabled" && !c.product.category.disabled)
    .map((c) => ({ id: c.product.id, name: c.product.name }));
  const trend = Array.from({ length: 30 }, (_, i) => ({
    day: chinaDay(now - (29 - i) * 86400000),
    income: 0,
    minutes: 0,
    count: 0
  }));
  for (const c of pay) {
    const day = trend.find((x) => x.day === chinaDay(+c.createdAt));
    if (day) day.income += Number(c.gross) - Number(c.fee);
  }
  for (const o of done) {
    const day = trend.find((x) => x.day === chinaDay(Date.parse(o.completedAt)));
    if (day) {
      day.count++;
      day.minutes +=
        Math.max(
          0,
          o.carriedMs +
            (o.startedAt && o.submittedAt ? +o.submittedAt - +o.startedAt - o.pausedMs : 0)
        ) / 60000;
    }
  }
  const slots = live.map((r) => ({
    id: r.id,
    serviceTitle: r.serviceTitle,
    appointment: r.appointment,
    startedAt: r.startedAt,
    startRequestedAt: r.startRequestedAt,
    status: r.status,
    refundStatus: r.refundStatus,
    share: orderShare({
      paidAmount: Number(r.paidAmount),
      discountFen: r.discountFen,
      workerFeePct: r.workerFeePct ?? (w.grade === "top" ? 15 : 20),
      status: r.status
    }),
    ...windowOf(r)
  }));
  const work = slots.map((x) => ({
    ...x,
    conflict:
      x.status !== "pendingDone" &&
      slots.some(
        (y) =>
          y.id !== x.id &&
          y.status !== "pendingDone" &&
          x.start < (y.end ?? Infinity) &&
          y.start < (x.end ?? Infinity)
      )
  }));
  const profile = w.publicProfile;
  const month = await db.workerCredit.aggregate({
    where: {
      userId,
      state: "valid",
      createdAt: { gte: new Date(today.slice(0, 7) + "-01T00:00:00+08:00") }
    },
    _sum: { gross: true, fee: true }
  });
  const next = await db.workerWithdrawal.groupBy({
    by: ["scheduledDay"],
    where: { userId, status: "approved" },
    orderBy: { scheduledDay: "asc" },
    _sum: { amount: true },
    take: 1
  });
  return {
    work,
    name: profile?.workerNickname || "打手",
    grade: w.grade,
    monthIncome: Number(month._sum.gross) - Number(month._sum.fee),
    payout: next[0] ? { day: next[0].scheduledDay, amount: Number(next[0]._sum.amount) } : null,
    trend,
    products,
    missing: all.filter((p) => !products.some((q) => q.id === p.id)).map((p) => p.name),
    shift: w.shift,
    available:
      w.presenceMode === "online" &&
      !w.exitState &&
      products.some((p) => canReceive(w.shift, p.id)),
    assigned,
    acceptance: recent ? Math.min(100, Math.round((100 * accepted) / recent)) : null,
    clients: clients.length,
    repeat: clients.filter((x) => x._count._all > 1).length,
    chosen: await db.bizOrder.count({
      where: { assignedWorkerId: userId, preferredWorkerId: w.id, paidAmount: { gt: 0 } }
    }),
    complete:
      [
        profile?.workerNickname,
        profile?.workerAvatar,
        profile?.bio,
        profile?.skills,
        profile?.serviceHours
      ].filter(Boolean).length * 20,
    push: w.pushStatus,
    authorized: !!w.pushAt
  };
}
export async function checkWait(db: PrismaService) {
  const now = Date.now();
  const list = await db.bizOrder.findMany({
    where: {
      assignedWorkerId: { not: null },
      refundStatus: { in: ["none", "rejected"] },
      OR: [
        {
          status: "serving",
          startedAt: null,
          startRequestedAt: { lte: new Date(now - 120000) },
          startAlert: { lt: 2 }
        },
        { status: "pendingTake", waitSince: { lte: new Date(now - 300000) }, missedAt: null }
      ]
    }
  });
  for (const row of list) {
    const missed = row.status === "pendingTake",
      step = row.startRequestedAt && now - +row.startRequestedAt >= 600000 ? 2 : 1;
    if (!missed && row.startAlert >= step) continue;
    await db.$transaction(async (tx) => {
      if (
        (
          await tx.bizOrder.updateMany({
            where: {
              id: row.id,
              updatedAt: row.updatedAt,
              startAlert: row.startAlert,
              ...(missed ? { missedAt: null } : {})
            },
            data: missed ? { missedAt: new Date() } : { startAlert: step }
          })
        ).count
      )
        await notify(
          tx,
          row,
          missed
            ? "派单超过5分钟未接，已提醒客服"
            : step === 2
              ? "等待开工超过10分钟，已转客服"
              : "打手已就绪，请确认开工",
          "timer"
        );
    });
  }
}
export async function waitAction(db: PrismaService, userId: string, id: string, exit: boolean) {
  return db.$transaction(async (tx) => {
    const row = await tx.bizOrder.findUniqueOrThrow({ where: { id } });
    if (
      row.status !== "serving" ||
      row.assignedWorkerId !== userId ||
      row.startedAt ||
      !row.startRequestedAt ||
      row.refundStatus === "pending" ||
      Date.now() - +row.startRequestedAt < (exit ? 15 : 5) * 60000 ||
      (!exit && row.startNudge)
    )
      throw new ConflictException("当前不可操作，请刷新");
    await tx.bizOrder.update({
      where: { id, updatedAt: row.updatedAt },
      data: exit
        ? {
            status: "pendingTake",
            missedAt: null,
            changeRequest: Prisma.DbNull,
            assignedWorkerId: null,
            workerName: "",
            assignedAt: "",
            acceptedAt: null,
            startRequestedAt: null,
            startAlert: 0,
            startNudge: null,
            needsChoice: !row.allowReplacement,
            waitSince: new Date(),
            workerFeePct: null,
            workerGrade: null,
            dispatchLog: (row.dispatchLog || "") + "\n等待15分钟未开工，打手免责退出"
          }
        : { startNudge: new Date() }
    });
    await tx.operationsAudit.create({
      data: {
        actor: userId,
        kind: exit ? "waitExit" : "startNudge",
        target: id,
        detail: { minutes: Math.floor((Date.now() - +row.startRequestedAt) / 60000) }
      }
    });
    await notify(tx, row, exit ? "等待超时，打手已免责退出" : "请及时确认开始服务", "timer");
  });
}
