import { ConflictException } from "@nestjs/common";
import { Prisma, type BizOrder } from "@prisma/client";
type DB = Prisma.TransactionClient;
export const depositTarget = 30000;
export const feePercent = (grade: string) => (grade === "top" ? 15 : 20);
export const chinaDay = (time: number) => new Date(time + 28800000).toISOString().slice(0, 10);
export function nextMonday(now: Date) {
  const day = new Date(now.getTime() + 28800000).getUTCDay();
  return chinaDay(now.getTime() + (7 - ((day + 6) % 7)) * 86400000);
}
// 金额全程使用分，平台费用四舍五入，余数归打手。
export function split(gross: number, feePct: number, held: number) {
  const fee = Math.floor((gross * feePct + 50) / 100);
  const deposit = Math.min(Math.max(0, depositTarget - held), gross - fee);
  return { gross, fee, deposit, net: gross - fee - deposit };
}
// 同一打手的提现、实缴、结单和退款均先锁定这一行，避免并发重复占用。
export async function lockWorker(db: DB, userId: string) {
  // 版本与账目在同一事务中提交或回滚。原子 UPDATE 同时获得打手行锁。
  await db.$executeRaw`UPDATE WorkerAccount SET ledgerRevision=ledgerRevision+1 WHERE userId=${userId}`;
  const [worker] = await db.$queryRaw<
    Array<{
      withdrawFrozen: boolean;
      exitState: string;
      grade: string;
      status: string;
      joinStatus: string;
    }>
  >`SELECT withdrawFrozen,exitState,grade,status,joinStatus FROM WorkerAccount WHERE userId=${userId} FOR UPDATE`;
  if (!worker) throw new ConflictException("打手账号不存在");
  return worker;
}
export async function deposits(db: DB, userId: string) {
  const cash = await db.workerDeposit.aggregate({ where: { userId }, _sum: { amount: true } });
  const offset = await db.workerCredit.aggregate({
    where: { userId, state: { not: "reversed" } },
    _sum: { deposit: true }
  });
  const paid = cash._sum.amount ?? 0,
    earned = Number(offset._sum.deposit ?? 0);
  return { paid, earned, held: paid + earned, target: depositTarget };
}
export async function creditOrder(db: DB, row: BizOrder) {
  const userId = row.assignedWorkerId;
  if (!userId || row.paidAmount.lte(0)) throw new ConflictException("结单需有实付金额和接单打手");
  const worker = await lockWorker(db, userId);
  if (await db.workerCredit.findUnique({ where: { orderId: row.id } }))
    throw new ConflictException("该订单已记账");
  const grade = row.workerGrade ?? worker.grade;
  const feePct = row.workerFeePct ?? feePercent(grade);
  const gross = row.paidAmount.times(100).toNumber() + (row.discountFen ?? 0);
  const { held } = await deposits(db, userId);
  await db.workerCredit.create({
    data: {
      userId,
      orderId: row.id,
      orderNo: row.orderNo,
      title: row.serviceTitle,
      grade,
      feePct,
      ...split(gross, feePct, held)
    }
  });
  return { workerGrade: grade, workerFeePct: feePct };
}
export async function changeRefund(
  db: DB,
  userId: string,
  orderId: string,
  state: "held" | "valid" | "reversed"
) {
  await lockWorker(db, userId);
  const credit = await db.workerCredit.findUnique({ where: { orderId } });
  if (!credit || credit.state === "reversed") return;
  if (credit.userId !== userId) throw new ConflictException("收益归属异常");
  await db.workerCredit.update({
    where: { orderId },
    data: { state, reversedAt: state === "reversed" ? new Date() : null }
  });
  if (state !== "valid" && credit.withdrawalId) {
    // 已确认的提现明细不可被静默改额。整笔失效，其他订单释放供重新确认。
    const id = credit.withdrawalId;
    const original = await db.workerWithdrawal.findUniqueOrThrow({ where: { id } });
    const affected = await db.workerWithdrawal.findMany({
      where: {
        userId,
        ...(state === "reversed" && original.status === "paid" && Number(credit.net) > 0
          ? {}
          : { id }),
        status: { in: ["pending", "approved"] }
      },
      select: { id: true }
    });
    const ids = affected.map((r) => r.id);
    if (ids.length) {
      await db.opsEvent.create({
        data: {
          userId,
          side: "worker",
          category: "payout",
          target: id,
          title: "退款影响提现，原申请已作废，请核对其余可提现订单"
        }
      });
      await db.workerWithdrawal.updateMany({
        where: { id: { in: ids } },
        data: { status: "void", reason: "订单退款导致结算变更，请重新核对并申请" }
      });
      await db.workerCredit.updateMany({
        where: { withdrawalId: { in: ids } },
        data: { withdrawalId: null }
      });
    }
  }
}

export function orderShare(order: {
  discountFen?: number;
  paidAmount: number;
  workerFeePct?: number | null;
  status: string;
}) {
  const gross = Math.round(order.paidAmount * 100) + (order.discountFen ?? 0);
  const rate = order.workerFeePct ?? (order.status === "done" ? 30 : 20);
  return (gross - split(gross, rate, depositTarget).fee) / 100;
}
