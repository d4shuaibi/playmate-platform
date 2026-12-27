import { queueOfficial } from "./official-alerts";
import { BadRequestException, ConflictException, ForbiddenException } from "@nestjs/common";
import { BizOrder, Prisma } from "@prisma/client";
import { PrismaService } from "../../prisma/prisma.service";
export const ok = <T>(data: T) => ({ data, code: 0, message: "ok" });
export const clean = (v: unknown) => (typeof v === "string" ? v.trim() : "");
export function clock(
  row: Pick<
    BizOrder,
    | "submittedAt"
    | "refundedAt"
    | "pausedMs"
    | "pausedAt"
    | "carriedMs"
    | "startedAt"
    | "durationMin"
    | "pauseBy"
    | "pauseReason"
    | "status"
  >,
  now = Date.now()
) {
  const end = row.submittedAt?.getTime() ?? row.refundedAt?.getTime() ?? now;
  const pause =
    (row.pausedMs ?? 0) + (row.pausedAt ? Math.max(0, end - row.pausedAt.getTime()) : 0);
  const elapsed =
    (row.carriedMs || 0) + (row.startedAt ? Math.max(0, end - row.startedAt.getTime() - pause) : 0);
  return {
    duration: row.durationMin || 0,
    elapsed,
    pause,
    paused: !!row.pausedAt,
    request: row.pauseBy,
    reason: row.pauseReason,
    running: row.status === "serving" && !row.pausedAt && !!row.startedAt,
    at: now
  };
}
export async function notify(
  db: Prisma.TransactionClient,
  row: BizOrder,
  title: string,
  category = "order"
) {
  const data = [
    { side: "user", id: row.userId },
    { side: "worker", id: row.assignedWorkerId }
  ].flatMap(({ side, id }) =>
    id
      ? [
          {
            ...queueOfficial(side, category),
            side,
            userId: id,
            target: row.id,
            title: title + " · " + row.serviceTitle.slice(0, 65),
            category
          }
        ]
      : []
  );
  if (data.length) await db.opsEvent.createMany({ data });
}
export async function timerAction(db: PrismaService, user: string, b: Record<string, unknown>) {
  return db.$transaction(async (tx) => {
    const r = await tx.bizOrder.findUnique({ where: { id: clean(b.id) } });
    if (
      !r ||
      !r.assignedWorkerId ||
      !r.userId ||
      r.userId === r.assignedWorkerId ||
      ![r.userId, r.assignedWorkerId].includes(user)
    )
      throw new ForbiddenException();
    const role = r.userId === user ? "user" : "worker";
    if (
      role === "worker" &&
      !(await tx.workerAccount.count({
        where: { userId: user, status: "active", joinStatus: "approved" }
      }))
    )
      throw new ForbiddenException();
    if (
      r.status !== "serving" ||
      !r.durationMin ||
      !r.startedAt ||
      r.updatedAt.toISOString() !== b.revision ||
      r.refundStatus === "approved" ||
      r.refundStatus === "pending"
    )
      throw new ConflictException("服务状态已变化，请刷新");
    const reason = clean(b.reason),
      action = clean(b.action),
      now = new Date();
    const patch: Prisma.BizOrderUpdateManyMutationInput = {
      updatedAt: new Date(Math.max(now.getTime(), r.updatedAt.getTime() + 1))
    };
    let label = "";
    if (action === "request" && !r.pauseBy && !r.pausedAt && reason && reason.length <= 200) {
      patch.pauseBy = role;
      patch.pauseReason = reason;
      label = "申请暂停";
    } else if (action === "confirm" && r.pauseBy && r.pauseBy !== role && !r.pausedAt) {
      patch.pausedAt = now;
      label = "已确认暂停";
    } else if (action === "cancel" && r.pauseBy && !r.pausedAt) {
      patch.pauseBy = null;
      patch.pauseReason = null;
      label = "取消暂停申请";
    } else if (action === "resume" && r.pausedAt) {
      patch.pausedMs = Math.min(
        2147483647,
        r.pausedMs + Math.max(0, now.getTime() - r.pausedAt.getTime())
      );
      patch.pauseBy = null;
      patch.pauseReason = null;
      patch.pausedAt = null;
      label = "恢复计时";
    } else throw new BadRequestException("请检查暂停原因、申请人或计时状态");
    const result = await tx.bizOrder.updateMany({
      where: {
        id: r.id,
        updatedAt: r.updatedAt,
        status: "serving",
        assignedWorkerId: r.assignedWorkerId,
        refundStatus: r.refundStatus
      },
      data: patch
    });
    if (!result.count) throw new ConflictException("状态已变化，请刷新");
    await tx.operationsAudit.create({
      data: {
        actor: user,
        kind: "timer",
        target: r.id,
        detail: { action, role, reason: action === "request" ? reason : r.pauseReason }
      }
    });
    await notify(tx, r, label, "timer");
    return ok(true);
  });
}

export async function qualityStats(db: PrismaService, ids: string[]) {
  const rows = ids.length
    ? await db.$queryRaw<
        {
          uid: string;
          total: bigint;
          recent: bigint;
          positive: bigint;
          rated: bigint;
          buyers: bigint;
          repeaters: bigint;
          hours: number;
          issues: bigint;
        }[]
      >`SELECT uid,SUM(cnt) total,SUM(recent) recent,SUM(positive) positive,SUM(rated) rated,SUM(cnt>0) buyers,SUM(cnt>1) repeaters,SUM(ms)/3600000 hours,SUM(issues) issues FROM
(SELECT assignedWorkerId uid,userId,SUM(status='done') cnt,SUM(status='done' AND completedAt>=${new Date(Date.now() - 2592000000).toISOString()}) recent,SUM(IF(status='done' AND completedAt>=${new Date(Date.now() - 2592000000).toISOString()} AND rating>=4,1,0)) positive,SUM(status='done' AND completedAt>=${new Date(Date.now() - 2592000000).toISOString()} AND rating IS NOT NULL) rated,SUM(IF(status='done',GREATEST(0,COALESCE(TIMESTAMPDIFF(MICROSECOND,startedAt,submittedAt)/1000,0)-pausedMs)+carriedMs,0)) ms,SUM(IF(complaintConfirmed=1,1,0)) issues FROM biz_orders WHERE assignedWorkerId IN (${Prisma.join(ids)}) AND (complaintConfirmed=1 OR (status='done' AND refundStatus IN ('none','rejected'))) GROUP BY assignedWorkerId,userId) grouped GROUP BY uid`
    : [];

  return rows;
}
