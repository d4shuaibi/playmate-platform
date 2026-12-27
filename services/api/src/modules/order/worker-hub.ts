import { DeskGuard } from "./desk";
import { workStats } from "./shifts";
import { saveShift, serviceChange, assess, resources, publish } from "./agreements";
import { WorkerRoleGuard } from "../auth/worker-role.guard";
import {
  Controller,
  Get,
  Post,
  Body,
  Req,
  Query,
  UseGuards,
  ConflictException,
  ForbiddenException,
  BadRequestException,
  Header
} from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../../prisma/prisma.service";
import { MiniAuthGuard } from "../auth/mini-auth.guard";
import { AdminAuthGuard } from "../auth/admin-auth.guard";
import { AdminPermissionGuard } from "../auth/admin-permission.guard";
import { RequireAdminPermissions as permit } from "../auth/admin-permission.decorator";
import { FilesService } from "../files/files.service";
import { chinaDay, lockWorker } from "../worker/worker-ledger";
import { account } from "../worker/withdrawals.service";
import { publicFields, ProfileInput } from "../worker/public-profile";
import { workerPolicy } from "./worker-policy";
import { ok, clean, qualityStats } from "./ops";
import { OrderService } from "./order.service";
import { OrderAlerts } from "./order-alerts";
type DB = Prisma.TransactionClient;
type Input = Record<string, unknown>;
type Mini = { miniAuth: { sub: string } };
type Admin = { adminAuth: { sub: string; role: string } };
const deny = (message: string): never => {
  throw new ConflictException(message);
};
async function active(db: DB, userId: string) {
  const w = await db.workerAccount.findUnique({
    where: { userId },
    include: { publicProfile: true }
  });
  if (!w || w.status !== "active" || w.joinStatus !== "approved") throw new ForbiddenException();
  return w;
}
async function eligibility(db: DB, userId: string) {
  const funds = await account(db, userId);
  if (
    funds.frozen ||
    funds.held ||
    funds.amount ||
    funds.debt ||
    funds.requests.some((x) => ["pending", "approved"].includes(x.status)) ||
    (await db.bizOrder.count({
      where: {
        assignedWorkerId: userId,
        OR: [
          { status: { in: ["pendingPay", "pendingTake", "serving", "pendingDone"] } },
          { refundStatus: "pending" },
          { complaint: { not: null }, resolution: null }
        ]
      }
    })) ||
    (await db.serviceTicket.count({
      where: {
        state: { not: "closed" },
        orderId: {
          in: (
            await db.bizOrder.findMany({
              where: { assignedWorkerId: userId },
              select: { id: true }
            })
          ).map((i) => i.id)
        }
      }
    })) ||
    (await db.workerCase.count({ where: { userId, status: "pending", kind: { not: "exit" } } }))
  )
    deny("请先处理在途订单、争议、申请、冻结、欠款和可提现余额");
  return funds.deposit.held;
}
async function metrics(db: PrismaService, userId: string) {
  const [q] = await qualityStats(db, [userId]);
  const policy = await workerPolicy(db);
  const recent = Number(q?.recent ?? 0),
    rated = Number(q?.rated ?? 0),
    positive = rated ? Math.floor((Number(q.positive) * 100) / rated) : 0;
  return {
    recent,
    rated,
    positive,
    total: Number(q?.total ?? 0),
    issues: Number(q?.issues ?? 0),
    policy,
    qualified: recent >= policy.jobs && positive >= policy.positive
  };
}
function profile(b: Input) {
  const serviceHours = clean(b.serviceHours);
  if (serviceHours.length > 60 || /\d{11}/.test(serviceHours))
    throw new BadRequestException("服务时间格式不正确");
  return { ...publicFields(b as ProfileInput, true), serviceHours };
}
function image(db: PrismaService, value: unknown) {
  const src = clean(value);
  if (!src || src.length > 7000000) throw new BadRequestException("请上传5MB以内的截图");
  const bytes = Buffer.from(src, "base64");
  new FilesService(db).imageType(bytes);
  return new Uint8Array(bytes);
}
@Controller("mini/club")
@UseGuards(MiniAuthGuard)
export class WorkerHub {
  constructor(
    private db: PrismaService,
    private orders: OrderService,
    private alerts: OrderAlerts
  ) {}
  @UseGuards(WorkerRoleGuard) @Post("shift") shift(@Req() r: Mini, @Body() b: Input) {
    return saveShift(this.db, r.miniAuth.sub, b);
  }
  @Post("service-change") async change(@Req() r: Mini, @Body() b: Input) {
    if (!["agree", "reject"].includes(clean(b.act))) await active(this.db, r.miniAuth.sub);
    return serviceChange(this.db, r.miniAuth.sub, b);
  }
  @UseGuards(WorkerRoleGuard) @Get("worker-resources") async learn(@Req() r: Mini) {
    const userId = r.miniAuth.sub;
    const config = (await resources(this.db)).data as Input;
    return ok({
      training: config.training,
      news: config.news,
      featured: Array.isArray(config.featured) && config.featured.includes(userId)
    });
  }
  @Get("worker-policy") async rules() {
    return ok(await workerPolicy(this.db));
  }
  @Post("begin") async begin(@Req() r: Mini, @Body() b: Input) {
    const uid = r.miniAuth.sub;
    if (b.confirm !== true) await active(this.db, uid);
    return this.orders.begin(uid, clean(b.id), b.confirm === true);
  }
  @UseGuards(WorkerRoleGuard) @Post("worker-push") async push(@Req() r: Mini, @Body() b: Input) {
    const userId = r.miniAuth.sub;
    await active(this.db, userId);
    const template = this.alerts.workerTemplate();
    if (!template || b.template !== template) deny("请刷新模板");
    await this.db.workerAccount.update({
      where: { userId },
      data: {
        pushAt: b.accept === true ? new Date() : null,
        pushStatus: b.accept === true ? "等待通知" : "未授权"
      }
    });
    return ok(true);
  }
  @Header("Cache-Control", "no-store") @UseGuards(WorkerRoleGuard) @Get("worker-focus") async focus(
    @Req() r: Mini
  ) {
    const userId = r.miniAuth.sub;
    const w = await active(this.db, userId);
    const [stats, free, paid, recovery] = await Promise.all([
      workStats(this.db, userId),
      this.db.workerCredit.aggregate({
        where: { userId, state: "valid", withdrawalId: null },
        _sum: { net: true }
      }),
      this.db.workerCredit.aggregate({
        where: { userId, state: "reversed", withdrawalId: { not: null } },
        _sum: { net: true }
      }),
      this.db.workerWithdrawal.groupBy({
        by: ["status"],
        where: { userId, status: { in: ["paid", "approved", "pending"] } },
        _sum: { recovery: true }
      })
    ]);
    const debt = Math.max(
      0,
      Number(paid._sum.net) - recovery.reduce((n, v) => n + Number(v._sum.recovery), 0)
    );
    return ok({
      ...stats,
      template: this.alerts.workerTemplate(),
      amount: Math.max(0, Number(free._sum.net) - debt),
      blocked:
        w.withdrawFrozen ||
        w.exitState === "payable" ||
        recovery.some((v) => v.status !== "paid" && Number(v._sum.recovery) > 0)
    });
  }
  @Header("Cache-Control", "no-store") @UseGuards(WorkerRoleGuard) @Get("worker-hub") async hub(
    @Req() r: Mini,
    @Query("month") input?: string
  ) {
    const userId = r.miniAuth.sub,
      w = await active(this.db, userId);
    const month = input || chinaDay(Date.now()).slice(0, 7);
    if (!/^20\d\d-(0[1-9]|1[012])$/.test(month)) throw new BadRequestException();
    const gte = new Date(month + "-01T00:00:00+08:00"),
      lt = new Date(Date.UTC(+month.slice(0, 4), +month.slice(5), 1, -8));
    const [stats, favorites, reviews, cases, wallet, credits, payouts] = await Promise.all([
      metrics(this.db, userId),
      this.db.clubFavorite.count({ where: { target: w.id, kind: "worker" } }),
      this.db.bizOrder.findMany({
        where: { assignedWorkerId: userId, rating: { not: null } },
        orderBy: { createdAt: "desc" },
        take: 100,
        select: { id: true, orderNo: true, rating: true, review: true, serviceTitle: true }
      }),
      this.db.workerCase.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: 100 }),
      account(this.db, userId),
      this.db.workerCredit.findMany({
        where: { userId, OR: [{ createdAt: { gte, lt } }, { reversedAt: { gte, lt } }] },
        orderBy: { createdAt: "desc" }
      }),
      this.db.workerWithdrawal.aggregate({
        where: { userId, status: "paid", paidAt: { gte, lt } },
        _sum: { amount: true, recovery: true }
      })
    ]);
    const lines = credits.map((c) => ({
      orderNo: c.orderNo,
      title: c.title,
      gross: +c.gross,
      fee: +c.fee,
      deposit: +c.deposit,
      net: +c.net,
      state: c.state,
      inMonth: c.createdAt >= gte && c.createdAt < lt,
      reversed: !!c.reversedAt && c.reversedAt >= gte && c.reversedAt < lt
    }));
    return ok({
      month,
      stats,
      favorites,
      reviews,
      cases,
      lines,

      paid: Number(payouts._sum.amount),
      recovered: Number(payouts._sum.recovery),
      amount: wallet.amount,
      deposit: wallet.deposit.held,
      debt: wallet.debt,
      blocked: wallet.blocked,
      grade: w.grade,
      profile: w.publicProfile,
      accepted: w.acceptedJobs,
      declined: w.declinedJobs,
      exitState: w.exitState,
      push: w.pushStatus,
      template: this.alerts.workerTemplate()
    });
  }
  @UseGuards(WorkerRoleGuard) @Post("more-proof") async more(@Req() r: Mini, @Body() b: Input) {
    const id = clean(b.id),
      userId = r.miniAuth.sub,
      picture = image(this.db, b.image);
    return this.db.$transaction(async (tx) => {
      const hit = await tx.workerCase.updateMany({
        where: { id, userId, status: "pending", kind: { in: ["incident", "appeal", "recheck"] } },
        data: { updatedAt: new Date() }
      });
      if (!hit.count) deny("该申请已结束");
      if ((await tx.workerCaseProof.count({ where: { caseId: id } })) >= 3) deny("最多三张凭证");
      await tx.workerCaseProof.create({ data: { caseId: id, picture } });
      return ok(true);
    });
  }
  @UseGuards(WorkerRoleGuard) @Post("worker-case") async submit(@Req() r: Mini, @Body() b: Input) {
    const userId = r.miniAuth.sub,
      kind = clean(b.kind),
      text = clean(b.text),
      id = clean(b.id);
    await active(this.db, userId);
    if (
      !["profile", "promotion", "appeal", "incident", "feedback", "recheck", "exit"].includes(
        kind
      ) ||
      text.length > 500 ||
      (["appeal", "incident", "feedback", "recheck"].includes(kind) && !text)
    )
      throw new BadRequestException("请填写申请说明，最多500字");
    const picture =
      b.image && ["appeal", "incident"].includes(kind) ? image(this.db, b.image) : null;
    const promotion = kind === "promotion" ? await metrics(this.db, userId) : null;
    if (promotion && !promotion.qualified) deny("未达到晋级门槛");
    return this.db.$transaction(async (tx) => {
      const worker = await lockWorker(tx, userId);
      if (
        (worker.exitState && !["appeal", "incident"].includes(kind)) ||
        worker.status !== "active" ||
        worker.joinStatus !== "approved"
      )
        deny("当前不可申请");
      if (kind === "promotion" && worker.grade === "top") deny("已经是顶级");
      const payload: Prisma.InputJsonObject = { text, ...(kind === "profile" ? profile(b) : {}) };
      let orderId = ["appeal", "incident"].includes(kind) ? id : null;
      if (kind === "feedback") {
        const score = Number(b.score);
        if (!Number.isInteger(score) || score < 1 || score > 5) deny("请选择满意度");
        Object.assign(payload, { score });
      }
      if (kind === "recheck") {
        const prev = await tx.workerCase.findFirstOrThrow({
          where: { userId, id, status: "rejected", kind: { in: ["incident", "appeal", "decline"] } }
        });
        orderId = prev.orderId;
        Object.assign(payload, { original: prev.result, ref: id, originalKind: prev.kind });
      }
      if (orderId !== null && kind !== "recheck") {
        const order = await tx.bizOrder.findFirstOrThrow({
          where: { id, assignedWorkerId: userId }
        });
        if (kind === "appeal" && !order.rating) deny("当前订单没有评价");
        await tx.bizOrder.update({
          where: { id, updatedAt: order.updatedAt },
          data: { updatedAt: new Date(Math.max(Date.now(), +order.updatedAt + 1)) }
        });
        Object.assign(payload, {
          orderNo: order.orderNo,
          refundReason: order.refundReason,
          review: order.review,
          rating: order.rating
        });
      }
      if (promotion) Object.assign(payload, promotion);
      if (kind === "exit") {
        const amount = (await account(tx, userId)).deposit.held;
        Object.assign(payload, { amount });
        await tx.workerAccount.update({
          where: { userId },
          data: { exitState: "pending", presenceMode: "rest" }
        });
      }
      const activeKey = [userId, kind, kind === "recheck" ? id : orderId].join(":");
      if (await tx.workerCase.count({ where: { activeKey } })) deny("已经提交，请等待审核");
      const c = await tx.workerCase.create({ data: { kind, userId, orderId, payload, activeKey } });
      if (picture) await tx.workerCaseProof.create({ data: { caseId: c.id, picture } });
      return ok(c.id);
    });
  }
}

@Controller("club")
@UseGuards(AdminAuthGuard, AdminPermissionGuard, DeskGuard)
export class HubAdmin {
  constructor(
    private db: PrismaService,
    private orders: OrderService
  ) {}
  @Post("assess") @permit("worker.audit") assess(@Req() r: Admin, @Body() b: Input) {
    return assess(this.db, r.adminAuth.sub, b);
  }
  @Get("resources") @permit("worker.audit") read() {
    return resources(this.db);
  }
  @Post("resources") @permit("order.write") publish(@Req() r: Admin, @Body() b: Input) {
    return publish(this.db, r.adminAuth.sub, b);
  }
  @Post("begin") @permit("worker.audit") begin(@Req() r: Admin, @Body() b: Input) {
    return this.orders.begin(r.adminAuth.sub, clean(b.id), true, true);
  }
  @Get("worker-cases") @permit("worker.audit") async list(
    @Req() r: Admin,
    @Query("history") history?: string
  ) {
    const finance = ["owner", "admin"].includes(r.adminAuth.role);
    const cases = await this.db.workerCase.findMany({
      where: {
        kind: finance ? undefined : { not: "exit" },
        status: history ? { in: ["approved", "rejected", "paid"] } : { in: ["pending", "payable"] }
      },
      orderBy: { createdAt: history ? "desc" : "asc" },
      take: 200
    });
    const workers = await this.db.workerAccount.findMany({
      where: finance ? {} : { userId: { in: cases.map((c) => c.userId) } },
      select: { userId: true, realName: true, withdrawFrozen: finance, grade: true }
    });
    const queue = await this.db.bizOrder.findMany({
      where: {
        OR: [
          { status: "pendingTake", missedAt: { not: null }, assignedWorkerId: { not: null } },
          { status: "pendingDone", reminderStep: { gte: 3 } },
          { status: "serving", startedAt: null, startRequestedAt: { not: null } }
        ]
      },
      select: {
        id: true,
        orderNo: true,
        status: true,
        serviceTitle: true,
        missedAt: true,
        startAlert: true,
        submittedAt: true,
        startRequestedAt: true,
        refundStatus: true
      },
      take: 200,
      orderBy: { updatedAt: "asc" }
    });
    return ok({ cases, workers, queue, policy: await workerPolicy(this.db), finance });
  }
  @Header("Cache-Control", "no-store") @Get("case-proof") @permit("worker.audit") async proof(
    @Req() r: Admin,
    @Query("id") id: string
  ) {
    const c = await this.db.workerCase.findUniqueOrThrow({ where: { id } });
    if (c.kind === "exit" && !["owner", "admin"].includes(r.adminAuth.role))
      throw new ForbiddenException();
    const original = c.kind === "recheck" ? clean((c.payload as Input).ref) : "";
    const images = await this.db.workerCaseProof.findMany({
      where: { caseId: { in: original ? [id, original] : [id] } }
    });
    return ok(
      images.map((i) => {
        const buf = Buffer.from(i.picture);
        return (
          "data:" + new FilesService(this.db).imageType(buf) + ";base64," + buf.toString("base64")
        );
      })
    );
  }
  @Post("worker-policy") @permit("order.write") async config(@Req() r: Admin, @Body() b: Input) {
    const rules = {
      hours: Number(b.hours),
      jobs: Number(b.jobs),
      positive: Number(b.positive),
      first: Number(b.first),
      second: Number(b.second),
      staff: Number(b.staff)
    };
    if (
      !Object.values(rules).every((n) => Number.isInteger(n) && n >= 0 && n <= 10000) ||
      rules.positive > 100 ||
      rules.hours > 720 ||
      !rules.first ||
      rules.first >= rules.second ||
      rules.second >= rules.staff ||
      (rules.hours && rules.hours * 60 <= rules.staff)
    )
      deny("提醒时间应依次递增并早于自动验收，最长720小时");
    const id = "workerPolicy";
    await this.db.$transaction([
      this.db.clubConfig.upsert({
        where: { id },
        create: { id, rules, operator: r.adminAuth.sub },
        update: { rules, operator: r.adminAuth.sub }
      }),
      this.db.operationsAudit.create({
        data: { actor: r.adminAuth.sub, kind: id, target: id, detail: rules }
      })
    ]);
    return ok(true);
  }
  @Post("freeze") @permit("order.write") async freeze(@Req() r: Admin, @Body() b: Input) {
    const userId = clean(b.userId),
      reason = clean(b.reason),
      withdrawFrozen = b.freeze === true;
    if (!reason || typeof b.freeze !== "boolean") deny("请填写原因");
    await this.db.$transaction([
      this.db.workerAccount.update({ where: { userId }, data: { withdrawFrozen } }),
      this.db.operationsAudit.create({
        data: {
          actor: r.adminAuth.sub,
          target: userId,
          kind: "freeze",
          detail: { reason, withdrawFrozen }
        }
      }),
      this.db.opsEvent.create({
        data: {
          userId,
          side: "worker",
          target: userId,
          category: "payout",
          title: ((withdrawFrozen ? "提现暂停" : "提现恢复") + " · " + reason).slice(0, 100)
        }
      })
    ]);
    return ok(true);
  }
  @Post("take-case") @permit("worker.audit") async take(@Req() r: Admin, @Body() b: Input) {
    const id = clean(b.id),
      actor = r.adminAuth.sub;
    const hit = await this.db.workerCase.updateMany({
      where: {
        id,
        status: "pending",
        actor: null,
        kind: { in: ["appeal", "incident", "recheck", "feedback", "decline"] }
      },
      data: { actor, result: "客服已受理，正在核实" }
    });
    if (!hit.count) deny("请刷新申请");
    return ok(true);
  }
  @Post("worker-review") @permit("worker.audit") async review(@Req() r: Admin, @Body() b: Input) {
    const id = clean(b.id),
      result = clean(b.result),
      actor = r.adminAuth.sub,
      approve = b.action === "approve",
      paid = b.action === "paid";
    const c = await this.db.workerCase.findUniqueOrThrow({ where: { id } });
    if (c.kind === "exit" && !["owner", "admin"].includes(r.adminAuth.role))
      throw new ForbiddenException();
    if (
      !result ||
      result.length > 500 ||
      (!approve && !paid && b.action !== "reject") ||
      (c.status !== (paid ? "payable" : "pending") &&
        !(c.kind === "exit" && c.status === "payable" && b.action === "reject")) ||
      (paid && c.kind !== "exit")
    )
      deny("请确认当前状态并填写处理说明");
    const payload = c.payload as Input,
      userId = c.userId;
    const picture = paid && payload.amount !== 0 ? image(this.db, b.image) : null;
    if (approve && c.kind === "promotion" && !(await metrics(this.db, userId)).qualified)
      deny("当前未达到晋级条件");
    return this.db.$transaction(async (tx) => {
      const w = await lockWorker(tx, userId);
      const status = paid
        ? "paid"
        : approve
          ? c.kind === "exit"
            ? "payable"
            : "approved"
          : "rejected";
      if (
        !(
          await tx.workerCase.updateMany({
            where: { id, status: c.status },
            data: {
              actor,
              result,
              status,
              activeKey: status === "payable" || c.kind === "recheck" ? c.activeKey : null
            }
          })
        ).count
      )
        deny("已处理");
      const where = { userId };
      if (c.kind === "exit") {
        const amount = approve || paid ? await eligibility(tx, userId) : 0;
        if (paid && (amount !== payload.amount || (amount > 0 && !picture)))
          deny("金额变更，请联系财务重新核对");
        if (approve)
          await tx.workerCase.update({
            where: { id },
            data: { payload: { ...payload, amount } as Prisma.InputJsonObject }
          });
        if (paid) {
          if (picture) await tx.workerCaseProof.create({ data: { caseId: id, picture } });
          await tx.user.update({ where: { id: userId }, data: { role: "USER" } });
        }
        await tx.workerAccount.update({
          where,
          data: paid
            ? {
                status: "disabled",
                exitState: "paid",
                refundedDeposit: amount,
                presenceMode: "rest",
                pushAt: null
              }
            : { exitState: approve ? "payable" : "" }
        });
      } else if (approve) {
        if (c.kind === "profile") {
          const fields = profile(payload);
          await tx.workerAccount.update({
            where,
            data: { publicProfile: { upsert: { create: fields, update: fields } } }
          });
        }
        if (c.kind === "promotion")
          await tx.workerAccount.update({ where, data: { grade: "top" } });
        if (c.kind === "decline" || (c.kind === "recheck" && payload.originalKind === "decline"))
          await tx.workerAccount.updateMany({
            where: { userId, declinedJobs: { gt: 0 } },
            data: { declinedJobs: { decrement: 1 } }
          });
      }
      await tx.operationsAudit.create({
        data: { kind: c.kind, target: id, actor, detail: { status, result, grade: w.grade } }
      });
      await tx.opsEvent.create({
        data: {
          userId,
          side: paid ? "user" : "worker",
          target: id,
          category: paid ? "exit" : "case",
          title: ("申请处理 · " + result).slice(0, 100)
        }
      });
      return ok(true);
    });
  }
}
