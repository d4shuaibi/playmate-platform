import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException
} from "@nestjs/common";
import { createHash } from "node:crypto";
import type { Prisma, WorkerCredit, WorkerWithdrawal } from "@prisma/client";
import { PrismaService } from "../../prisma/prisma.service";
import { chinaDay, deposits, depositTarget, lockWorker, nextMonday } from "./worker-ledger";
type DB = Prisma.TransactionClient;
function line(c: WorkerCredit) {
  return {
    orderNo: c.orderNo,
    title: c.title,
    grade: c.grade,
    feePct: c.feePct,
    gross: Number(c.gross),
    fee: Number(c.fee),
    deposit: Number(c.deposit),
    net: Number(c.net),
    state: c.state,
    createdAt: c.createdAt.toISOString()
  };
}
function record(r: WorkerWithdrawal) {
  return {
    id: r.id,
    userId: r.userId,
    status: r.status,
    amount: Number(r.amount),
    recovery: Number(r.recovery),
    lines: r.lines,
    reason: r.reason,
    createdAt: r.createdAt,
    scheduledDay: r.scheduledDay,
    paidAt: r.paidAt,
    reviewedAt: r.reviewedAt
  };
}
export async function account(db: DB, userId: string) {
  const worker = await db.workerAccount.findUnique({
    where: { userId },
    select: {
      refundedDeposit: true,
      withdrawFrozen: true,
      exitState: true,
      status: true,
      joinStatus: true,
      grade: true
    }
  });
  if (!worker) throw new NotFoundException("暂无打手账户");
  const credits = await db.workerCredit.findMany({
    where: { userId },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }]
  });
  const requests = await db.workerWithdrawal.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" }
  });
  const receipts = await db.workerDeposit.findMany({
    where: { userId },
    select: { amount: true, createdAt: true }
  });
  const deposit = await deposits(db, userId);
  const eligible = credits.filter((c) => !c.withdrawalId && c.state === "valid");
  const lines = eligible.map(line);
  const total = lines.reduce((n, c) => n + c.net, 0);
  const paidIds = new Set(requests.filter((r) => r.status === "paid").map((r) => r.id));
  const reversals = credits.filter(
    (c) => c.state === "reversed" && c.withdrawalId && paidIds.has(c.withdrawalId)
  );
  const recovered = requests.reduce(
    (n, r) => n + (["paid", "approved", "pending"].includes(r.status) ? Number(r.recovery) : 0),
    0
  );
  const debt = Math.max(0, reversals.reduce((n, c) => n + Number(c.net), 0) - recovered);
  const recovery = Math.min(debt, total);
  const amount = total - recovery;
  const held = credits.filter((c) => c.state === "held");
  const recovering = requests.some(
    (r) => Number(r.recovery) > 0 && ["pending", "approved"].includes(r.status)
  );
  const blocked =
    recovering ||
    worker.withdrawFrozen ||
    worker.exitState === "payable" ||
    worker.status !== "active" ||
    worker.joinStatus !== "approved";
  // 明细变化即要求重新确认，即使新旧金额相同。
  const version = createHash("sha256")
    .update(JSON.stringify({ lines, deposit, debt, amount }))
    .digest("hex");
  return {
    frozen: worker.withdrawFrozen,
    exitState: worker.exitState,
    recovering,
    grade: worker.grade,
    disabled: worker.status !== "active",
    deposit: {
      ...deposit,
      refunded: worker.refundedDeposit,
      held: Math.max(0, deposit.held - worker.refundedDeposit)
    },
    receipts,
    amount,
    recovery,
    debt,
    blocked,
    version,
    lines,
    adjustments: credits.filter((c) => c.state !== "valid").map(line),
    requests: requests.map(record),
    held: held.length,
    expectedDay: nextMonday(new Date())
  };
}
@Injectable()
export class WithdrawalsService {
  constructor(private readonly prisma: PrismaService) {}
  wallet(userId: string) {
    return this.prisma.$transaction((db) => account(db, userId), {
      isolationLevel: "RepeatableRead"
    });
  }
  submit(userId: string, version: unknown) {
    return this.prisma.$transaction(async (db) => {
      const worker = await lockWorker(db, userId);
      if (worker.status !== "active" || worker.joinStatus !== "approved")
        throw new ForbiddenException("打手账号不可用");
      const view = await account(db, userId);
      if (version !== view.version || !view.amount || view.blocked)
        throw new ConflictException("余额或订单状态已变更，请重新核对");
      const request = await db.workerWithdrawal.create({
        data: { userId, amount: view.amount, recovery: view.recovery, lines: view.lines }
      });
      const linked = await db.workerCredit.updateMany({
        where: { userId, state: "valid", withdrawalId: null },
        data: { withdrawalId: request.id }
      });
      if (linked.count !== view.lines.length) throw new ConflictException("请重新核对明细");
      return record(request);
    });
  }
  async register(userId: string, amount: unknown, reference: unknown, operatorId: string) {
    if (
      typeof amount !== "number" ||
      !Number.isInteger(amount) ||
      amount <= 0 ||
      amount > depositTarget ||
      typeof reference !== "string" ||
      !reference.trim() ||
      reference.trim().length > 100
    )
      throw new BadRequestException("请填写实缴金额和唯一收款流水号");
    try {
      return await this.prisma.$transaction(async (db) => {
        const worker = await lockWorker(db, userId);
        if (worker.exitState) throw new ConflictException("退押期间或已退出不可补录押金");
        const { held } = await deposits(db, userId);
        if (held + amount > depositTarget)
          throw new ConflictException("登记后押金超过300元，请刷新核对");
        return db.workerDeposit.create({
          data: { userId, amount, reference: reference.trim(), operatorId }
        });
      });
    } catch (error) {
      if ((error as { code?: string }).code === "P2002")
        throw new ConflictException("该流水号已登记");
      throw error;
    }
  }
  async list(compact = false) {
    const query = compact
      ? this.prisma.$queryRaw<
          (Omit<WorkerWithdrawal, "lines"> & { lineCount: bigint })[]
        >`SELECT id,userId,amount,status,reason,createdAt,reviewedAt,reviewedBy,scheduledDay,paidAt,paidBy,recovery,JSON_LENGTH(w.lines) lineCount FROM WorkerWithdrawal w ORDER BY createdAt DESC`
      : this.prisma.workerWithdrawal.findMany({ orderBy: { createdAt: "desc" } });
    const [workers, requests] = await this.prisma.$transaction([
      this.prisma.workerAccount.findMany({
        select: { userId: true, realName: true, withdrawFrozen: true, grade: true, status: true }
      }),
      query
    ]);
    const paused = new Set(
      workers.filter((w) => w.withdrawFrozen || w.status !== "active").map((w) => w.userId)
    );
    return {
      workers,
      today: chinaDay(Date.now()),
      requests: requests.map((r) => ({
        ...("lineCount" in r
          ? { ...record({ ...r, lines: [] }), lineCount: Number(r.lineCount) }
          : record(r)),
        reviewedBy: r.reviewedBy,
        paidBy: r.paidBy,
        paused: paused.has(r.userId)
      }))
    };
  }
  async process(id: string, operator: string, action: unknown, reason?: unknown, proof?: Buffer) {
    const request = await this.prisma.workerWithdrawal.findUnique({ where: { id } });
    if (!request) throw new NotFoundException("申请不存在");
    const userId = request.userId;
    return this.prisma.$transaction(async (db) => {
      const locked = await lockWorker(db, userId);
      const current = await db.workerWithdrawal.findUnique({ where: { id } });
      const now = new Date();
      if (!current || current.status !== (action === "paid" ? "approved" : "pending"))
        throw new ConflictException("申请状态已变更");
      const lines = await db.workerCredit.findMany({ where: { withdrawalId: id, userId } });
      const net = lines.reduce((n, c) => n + Number(c.net), 0);
      if (
        action !== "reject" &&
        (net !== Number(current.amount) + Number(current.recovery) ||
          lines.some((c) => c.state !== "valid") ||
          locked.withdrawFrozen ||
          locked.exitState === "payable" ||
          locked.status !== "active")
      )
        throw new ConflictException("存在退款或金额异常，请核对");
      const where = { id, status: current.status };
      if (action === "paid") {
        const day = chinaDay(now.getTime());
        if (
          !proof ||
          !current.scheduledDay ||
          day < current.scheduledDay ||
          new Date(day).getUTCDay() !== 1
        )
          throw new BadRequestException("请在排期当周或后续周一上传发放凭证");
        await db.workerPayoutProof.create({
          data: { withdrawalId: id, content: new Uint8Array(proof) }
        });
        await db.opsEvent.create({
          data: { userId, side: "worker", title: "提现已发放", category: "payout", target: id }
        });
        return record(
          await db.workerWithdrawal.update({
            where,
            data: { status: "paid", paidBy: operator, paidAt: now }
          })
        );
      }
      if (action !== "approve" && action !== "reject")
        throw new BadRequestException("审核动作无效");
      const note = typeof reason === "string" ? reason.trim() : "";
      if (action === "reject") {
        if (!note || note.length > 150) throw new BadRequestException("请填写150字以内的驳回原因");
        await db.workerCredit.updateMany({
          where: { withdrawalId: id },
          data: { withdrawalId: null }
        });
      }
      await db.opsEvent.create({
        data: {
          userId,
          side: "worker",
          title: action === "approve" ? "提现已通过" : "提现未通过",
          category: "payout",
          target: id
        }
      });
      return record(
        await db.workerWithdrawal.update({
          where,
          data: {
            status: action === "approve" ? "approved" : "rejected",
            scheduledDay: action === "approve" ? nextMonday(now) : null,
            reason: action === "reject" ? note : null,
            reviewedBy: operator,
            reviewedAt: now
          }
        })
      );
    });
  }
}
