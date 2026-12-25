import {
  Controller,
  Get,
  Post,
  Req,
  Body,
  Query,
  UseGuards,
  ConflictException,
  BadRequestException,
  ForbiddenException,
  Sse,
  Injectable,
  ExecutionContext
} from "@nestjs/common";
import { timer, exhaustMap, take } from "rxjs";
import { Prisma, type DeskTask } from "@prisma/client";
import { PrismaService } from "../../prisma/prisma.service";
import { AdminAuthGuard } from "../auth/admin-auth.guard";
import { AdminPermissionGuard } from "../auth/admin-permission.guard";
import { RequireAdminPermissions as permit } from "../auth/admin-permission.decorator";
import { ok, clean, clock } from "./ops";
import { chinaDay } from "../worker/worker-ledger";
import { windowOf } from "./shifts";
type Input = Record<string, unknown>;
type Staff = { adminAuth: { sub: string; role: string } };
const manager = (r: Staff) => ["admin", "owner"].includes(r.adminAuth.role);
const fail = () => {
  throw new ConflictException("负责人或进度已变更，请刷新后再操作");
};
const need = (s: unknown, n = 500) => {
  const v = clean(s);
  if (!v || v.length > n) throw new BadRequestException("请填写内容，最多" + n + "字");
  return v;
};
async function lock(tx: Prisma.TransactionClient, id: string) {
  // 先获取排他锁，再用当前读校验版本，避免重复读快照返回交接前的负责人。
  await tx.$executeRaw`INSERT INTO DeskTask (id,updatedAt) VALUES (${id},NOW(3)) ON DUPLICATE KEY UPDATE id=id`;
  const [task] = await tx.$queryRaw<DeskTask[]>`SELECT * FROM DeskTask WHERE id=${id} FOR UPDATE`;
  return task;
}
export async function own(tx: Prisma.TransactionClient, id: string, actor: string) {
  const t = await lock(tx, id);
  if (t.owner && t.owner !== actor) fail();
  if (!t.owner) {
    await tx.deskTask.update({
      where: { id },
      data: { owner: actor, stage: "跟进中", revision: { increment: 1 } }
    });
    await tx.deskLog.create({ data: { actor, orderId: id, kind: "认领", text: "操作时自动认领" } });
  }
}
@Injectable()
export class DeskGuard {
  constructor(private db: PrismaService) {}
  async canActivate(ctx: ExecutionContext) {
    const r = ctx
      .switchToHttp()
      .getRequest<Staff & { method: string; params: { id?: string }; body: Input }>();
    if (
      r.method !== "POST" ||
      !["begin", "assess", "assign", "resolve", "settle", "unassign"].includes(
        ctx.getHandler().name
      )
    )
      return true;
    const id = need(r.params.id || r.body.id, 100);
    if (!(await this.db.bizOrder.count({ where: { id } })))
      throw new BadRequestException("订单不存在");
    await this.db.$transaction((tx) => own(tx, id, r.adminAuth.sub));
    return true;
  }
}
@Controller("club")
@UseGuards(AdminAuthGuard, AdminPermissionGuard)
export class DeskController {
  constructor(private db: PrismaService) {}
  @Post("desk") @permit("order.dispatch") async change(@Req() r: Staff, @Body() b: Input) {
    const actor = r.adminAuth.sub,
      kind = need(b.kind, 20),
      target = clean(b.target),
      text = clean(b.text);
    if (kind === "值班") {
      const data = { duty: !!b.duty, seen: new Date() };
      await this.db.deskStaff.upsert({
        where: { id: actor },
        create: { id: actor, ...data },
        update: data
      });
      return ok(true);
    }
    if (kind === "已读") {
      if (!Array.isArray(b.events) || b.events.length > 100) throw new BadRequestException();
      await this.db.deskRead.createMany({
        data: b.events.map((e) => ({ actor, event: need(e, 180) })),
        skipDuplicates: true
      });
      return ok(true);
    }
    if (["排班", "知识库", "接管"].includes(kind) && !manager(r)) throw new ForbiddenException();
    if (kind === "排班" || kind === "知识库") {
      await this.db.$transaction(async (tx) => {
        if (kind === "排班") {
          if (
            !(await tx.adminAccount.count({ where: { username: target, status: "active" } })) ||
            text.length > 180
          )
            throw new BadRequestException();
          await tx.deskStaff.upsert({
            where: { id: target },
            create: { id: target, shift: text },
            update: { shift: text }
          });
        } else {
          const rules = { templates: need(b.templates, 5000), guide: need(text, 10000) },
            id = "desk-library";
          await tx.clubConfig.upsert({
            where: { id },
            create: { id, rules, operator: actor },
            update: { rules, operator: actor }
          });
        }
        await tx.deskLog.create({
          data: { orderId: "@settings", actor, kind, text: target + " " + text }
        });
      });
      return ok(true);
    }
    if (
      !Array.isArray(b.items) ||
      !b.items.length ||
      b.items.length > 100 ||
      (b.items.length > 1 && !["认领", "交接"].includes(kind))
    )
      throw new BadRequestException();
    const items = (b.items as Input[])
      .map((a) => ({ id: need(a.id, 100), revision: a.revision }))
      .sort((a, c) => a.id.localeCompare(c.id));
    await this.db.$transaction(async (tx) => {
      if (
        kind === "交接" &&
        (target === actor ||
          !(await tx.adminAccount.count({ where: { username: target, status: "active" } })))
      )
        throw new BadRequestException("请选择其他在用客服");
      if (
        (await tx.bizOrder.count({ where: { id: { in: items.map((a) => a.id) } } })) !==
        items.length
      )
        throw new BadRequestException("订单无效");
      for (const { id, revision } of items) {
        const t = await lock(tx, id);
        if (t.revision !== revision) fail();
        if (kind === "回访评分") {
          if (!manager(r)) throw new ForbiddenException();
          if (!t.owner || !/^([1-5]) .+/.test(text))
            throw new BadRequestException("请填写回访评分及依据");
          await tx.deskLog.create({
            data: { orderId: id, actor, kind, text: t.owner + " " + need(text) }
          });
          continue;
        }
        const data: Prisma.DeskTaskUpdateInput = { revision: { increment: 1 } };
        if (kind === "认领" || kind === "接管" || kind === "接收") {
          if ((kind === "认领" && t.owner) || (kind === "接收" && t.recipient !== actor)) fail();
          if (kind === "接管") need(text);
          Object.assign(data, { owner: actor, recipient: null, stage: "跟进中" });
        } else {
          if (t.owner !== actor) fail();
          if (kind === "交接") {
            if (t.recipient) fail();
            need(text);
            data.recipient = target;
          } else if (kind === "撤回交接") data.recipient = null;
          else if (kind === "释放" || kind === "办结")
            Object.assign(data, {
              owner: null,
              recipient: null,
              nextAt: null,
              stage: kind === "办结" ? "已办结" : "待认领"
            });
          else if (kind === "备注" || kind === "跟进") {
            need(text);
            if (kind === "跟进") {
              const date = new Date(clean(b.nextAt));
              if (!(date.getTime() > Date.now()))
                throw new BadRequestException("请选择将来的提醒时间");
              data.nextAt = date;
              data.stage = need(b.stage, 20);
            }
          } else throw new BadRequestException();
        }
        await tx.deskTask.update({ where: { id }, data });
        await tx.deskLog.create({
          data: {
            actor,
            orderId: id,
            kind,
            text: [
              kind === "交接" ? target : kind === "接管" ? t.owner : "",
              text.slice(0, 500),
              kind === "跟进" ? clean(b.nextAt) : ""
            ]
              .filter(Boolean)
              .join(" ")
          }
        });
      }
    });
    return ok(true);
  }
  @Get("desk") @permit("order.read") async board(@Req() r: Staff) {
    const db = this.db,
      actor = r.adminAuth.sub,
      now = Date.now(),
      from = new Date(chinaDay(now) + "T00:00:00+08:00");
    await db.deskStaff.updateMany({ where: { id: actor }, data: { seen: new Date() } });
    const [tasks, tickets, staff, accounts, workers, logs, library, cases] = await Promise.all([
      db.deskTask.findMany({
        where: { owner: { not: null } }
      }),
      db.serviceTicket.findMany({
        where: { state: "open" },
        orderBy: { updatedAt: "asc" },
        select: { id: true, orderId: true, updatedAt: true }
      }),
      db.deskStaff.findMany(),
      db.adminAccount.findMany({
        where: { status: "active" },
        select: { username: true, displayName: true }
      }),
      db.workerAccount.findMany({
        where: { status: "active", joinStatus: "approved", exitState: "" },
        select: { userId: true, presenceMode: true }
      }),
      db.deskLog.findMany({
        where: { createdAt: { gte: from }, ...(!manager(r) ? { actor } : {}) },
        orderBy: { createdAt: "desc" }
      }),
      db.clubConfig.findUnique({ where: { id: "desk-library" } }),
      db.workerCase.count({ where: { status: "pending", kind: { not: "exit" } } })
    ]);
    const today = await db.serviceTicket.findMany({
      where: { createdAt: { gte: from } },
      select: {
        createdAt: true,
        messages: {
          where: { staff: true },
          select: { author: true, createdAt: true },
          take: 1,
          orderBy: { createdAt: "asc" }
        }
      }
    });
    const orders = await db.bizOrder.findMany({
      select: {
        id: true,
        orderNo: true,
        status: true,
        serviceTitle: true,
        assignedWorkerId: true,
        submittedAt: true,
        waitSince: true,
        paidAt: true,
        createdAt: true,
        updatedAt: true,
        startedAt: true,
        acceptedAt: true,
        refundedAt: true,
        appointment: true,
        pausedMs: true,
        pausedAt: true,
        carriedMs: true,
        durationMin: true,
        pauseBy: true,
        pauseReason: true,
        refundStatus: true,
        complaint: true,
        resolution: true,
        disputeReason: true,
        disputeResult: true,
        dispatchLog: true,
        needsChoice: true
      },
      where: {
        OR: [
          { id: { in: [...tasks.map((t) => t.id), ...tickets.map((t) => t.orderId)] } },
          { status: { in: ["pendingTake", "serving", "pendingDone"] } },
          { refundStatus: "pending" },
          { complaint: { not: null }, resolution: null },
          { disputeReason: { not: null }, disputeResult: null }
        ]
      },
      orderBy: { createdAt: "asc" }
    });
    const byId = new Map(tasks.map((t) => [t.id, t])),
      open = new Map(tickets.map((t) => [t.orderId, t]));
    const windows = new Map<string, ReturnType<typeof windowOf>[]>();
    for (const row of orders) {
      if (!row.assignedWorkerId || !["serving", "pendingTake"].includes(row.status)) continue;
      const slots = windows.get(row.assignedWorkerId) || [];
      slots.push(windowOf(row));
      windows.set(row.assignedWorkerId, slots);
    }
    const rows = orders
      .flatMap((o) => {
        const task = byId.get(o.id),
          ticket = open.get(o.id),
          flags: string[] = [];
        const since = ticket?.updatedAt || o.waitSince || o.paidAt || o.createdAt;
        const age = Math.max(0, Math.floor((now - +since) / 60000));
        if (o.assignedWorkerId && ["serving", "pendingTake"].includes(o.status)) {
          const a = windowOf(o);
          if (
            (windows.get(o.assignedWorkerId) || []).filter(
              (v) => a.start < (v.end ?? Infinity) && v.start < (a.end ?? Infinity)
            ).length > 1
          )
            flags.push("时段冲突");
        }
        if (task?.recipient) flags.push("待交接");
        if (task?.nextAt && +task.nextAt <= now) flags.push("跟进到期");
        if (o.refundStatus === "pending") flags.push("待退款");
        if ((o.complaint && !o.resolution) || (o.disputeReason && !o.disputeResult))
          flags.push("争议");
        if (ticket) flags.push("工单");
        if (o.refundStatus !== "pending" && o.status === "pendingTake") {
          flags.push(o.assignedWorkerId ? "待接单" : o.needsChoice ? "待重选" : "待派单");
          if (now - +(o.waitSince || o.paidAt || o.createdAt) >= 300000) flags.push("超时");
          if ((o.dispatchLog?.match(/指派给/g)?.length || 0) > 1) flags.push("多次改派");
        }
        if (
          o.status === "serving" &&
          !o.startedAt &&
          now - +(o.appointment || o.acceptedAt || since) > 600000
        )
          flags.push("未开工");
        if (o.status === "serving" && o.durationMin && clock(o).elapsed >= o.durationMin * 60000)
          flags.push("服务超时");
        if (o.status === "pendingDone" && o.submittedAt && now - +o.submittedAt >= 43200000)
          flags.push("验收超时");
        if (!flags.length && !task?.owner) return [];
        const priority = flags.some((f) => /超时|争议|到期/.test(f))
          ? 0
          : ticket || o.refundStatus === "pending"
            ? 1
            : 2;
        return [
          {
            id: o.id,
            no: o.orderNo,
            title: o.serviceTitle,
            age,
            priority,
            flags,
            task,
            revision: task?.revision || 0,
            event: [
              o.id,
              +o.updatedAt,
              +(ticket?.updatedAt || 0),
              task?.revision || 0,
              flags.join(","),
              priority
            ].join(":")
          }
        ];
      })
      .sort((a, b) => a.priority - b.priority || b.age - a.age);
    const versions = await db.deskTask.findMany({
      where: { id: { in: rows.filter((x) => !x.task).map((x) => x.id) } }
    });
    for (const t of versions) {
      const x = rows.find((a) => a.id === t.id);
      if (x) {
        x.task = t;
        x.revision = t.revision;
      }
    }
    const reads = new Set(
      (
        await db.deskRead.findMany({ where: { actor, event: { in: rows.map((x) => x.event) } } })
      ).map((x) => x.event)
    );
    const busy = new Set(
      orders
        .filter((o) => ["pendingTake", "serving"].includes(o.status))
        .map((o) => o.assignedWorkerId)
    );
    return ok({
      actor,
      manager: manager(r),
      cases,
      library: library?.rules,
      rows: rows.map((x) => ({ ...x, read: reads.has(x.event) })),
      peak: manager(r)
        ? today.reduce<Record<string, number>>((a, t) => {
            const h = new Date(+t.createdAt + 28800000).getUTCHours();
            a[h] = (a[h] || 0) + 1;
            return a;
          }, {})
        : {},
      logs: logs.slice(0, 100),
      resources: workers.reduce<Record<string, number>>((a, w) => {
        const k =
          w.presenceMode === "online"
            ? busy.has(w.userId)
              ? "服务中"
              : "空闲"
            : w.presenceMode === "away"
              ? "暂离"
              : "休息";
        a[k] = (a[k] || 0) + 1;
        return a;
      }, {}),
      staff: accounts.map((a) => {
        const s = staff.find((v) => v.id === a.username),
          mine = logs.filter((l) => l.actor === a.username);
        return {
          ...a,
          ...(manager(r) || actor === a.username
            ? (() => {
                const samples = today
                  .filter((t) => t.messages[0]?.author === a.username)
                  .map((t) => +t.messages[0].createdAt - +t.createdAt);
                const scores = logs
                  .filter((l) => l.kind === "回访评分" && l.text.startsWith(a.username + " "))
                  .map((l) => Number(l.text.split(" ")[1]));
                return {
                  response: samples.length
                    ? Math.round(samples.reduce((v, n) => v + n, 0) / samples.length / 1000)
                    : null,
                  score: scores.length
                    ? (scores.reduce((n, x) => n + x, 0) / scores.length).toFixed(1)
                    : null
                };
              })()
            : {}),
          shift: s?.shift,
          duty: s?.duty && s.seen && now - +s.seen < 90000,
          load: tasks.filter((t) => t.owner === a.username).length,
          handled: new Set(mine.filter((l) => l.orderId !== "@settings").map((l) => l.orderId))
            .size,
          closed: mine.filter((l) => l.kind === "办结").length
        };
      })
    });
  }

  @Sse("desk-stream") @permit("order.read") stream() {
    // 定期断开，重连时重新验证权限
    return timer(0, 5000).pipe(
      take(12),
      exhaustMap(async () => ({
        data: JSON.stringify(
          await Promise.all([
            this.db.bizOrder.aggregate({ _max: { updatedAt: true } }),
            this.db.serviceTicket.aggregate({ _max: { updatedAt: true } }),
            this.db.deskTask.aggregate({ _max: { updatedAt: true } })
          ])
        )
      }))
    );
  }
  @Get("desk-search") @permit("order.read") async search(@Query("q") input: string) {
    const q = need(input, 100),
      match = { contains: q };
    const [workers, tickets] = await Promise.all([
      this.db.workerAccount.findMany({
        where: {
          OR: [
            { realName: match },
            { publicProfile: { workerNickname: match } },
            ...(/^DS\d{5,9}$/i.test(q)
              ? [{ publicProfile: { serial: Number(q.slice(2)) - 10000 } }]
              : [])
          ]
        },
        take: 50,
        select: { userId: true, publicProfile: { select: { workerNickname: true, serial: true } } }
      }),
      this.db.serviceTicket.findMany({
        where: { OR: [{ id: match }, { subject: match }] },
        take: 50,
        select: { orderId: true }
      })
    ]);
    return ok(
      await this.db.bizOrder.findMany({
        where: {
          OR: [
            { id: match },
            { orderNo: match },
            { userId: match },
            { user: { nickname: match } },
            { workerName: match },
            { assignedWorkerId: match },
            { gameId: match },
            { wxTransactionId: q },
            { refundNo: q },
            { refundProviderId: q },
            { id: { in: tickets.map((t) => t.orderId) } },
            { assignedWorkerId: { in: workers.map((w) => w.userId) } }
          ]
        },
        take: 50,
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          orderNo: true,
          serviceTitle: true,
          gameId: true,
          workerName: true,
          user: { select: { nickname: true } }
        }
      })
    );
  }
  @Get("desk-detail") @permit("order.read") async detail(@Query("id") id: string) {
    const db = this.db,
      o = await db.bizOrder.findUniqueOrThrow({
        where: { id: need(id, 100) },
        include: { user: { select: { nickname: true } } }
      });
    const buyer = { userId: o.userId || "-" },
      worker = { assignedWorkerId: o.assignedWorkerId || "-" };
    const [task, logs, tickets, orders, refunds, complaints, repeat, ratings, profile, history] =
      await Promise.all([
        db.deskTask.findUnique({ where: { id } }),
        db.deskLog.findMany({ where: { orderId: id }, orderBy: { createdAt: "desc" }, take: 100 }),
        db.serviceTicket.findMany({
          where: { orderId: id },
          include: { messages: { orderBy: { createdAt: "asc" } } },
          orderBy: { updatedAt: "desc" }
        }),
        db.bizOrder.aggregate({
          where: { ...buyer, status: "done" },
          _count: true,
          _sum: { paidAmount: true }
        }),
        db.bizOrder.count({ where: { ...buyer, refundStatus: "approved" } }),
        db.bizOrder.count({ where: { ...buyer, complaint: { not: null } } }),
        db.bizOrder.count({ where: { ...buyer, ...worker, status: "done" } }),
        db.bizOrder.aggregate({ where: worker, _avg: { rating: true } }),
        db.workerAccount.findFirst({
          where: { userId: worker.assignedWorkerId },
          select: { acceptedJobs: true, declinedJobs: true }
        }),
        db.bizOrder.findMany({
          where: { ...buyer, id: { not: id } },
          take: 6,
          orderBy: { createdAt: "desc" },
          select: { id: true, orderNo: true, serviceTitle: true, workerName: true }
        })
      ]);
    return ok({
      task,
      logs,
      tickets,
      orders,
      refunds,
      complaints,
      repeat,
      rating: ratings._avg.rating,
      profile,
      history,
      buyer: o.user?.nickname,
      dispatch: o.dispatchLog,
      times: [
        ["下单", o.createdAt],
        ["付款", o.paidAt],
        ["派单", o.assignedAt],
        ["接单", o.acceptedAt],
        ["开工", o.startedAt],
        ["交付", o.submittedAt],
        ["争议", o.disputedAt],
        ["结单", o.completedAt],
        ["退款", o.refundedAt]
      ].filter((a) => a[1])
    });
  }
  @Get("desk-rank") @permit("order.read") async rank(@Query("id") id: string) {
    const o = await this.db.bizOrder.findUniqueOrThrow({ where: { id: need(id, 100) } });
    // 已完成记录仅取按打手汇总的近 30 天指标，避免每次派单拉取整月流水。
    const history = await this.db.$queryRaw<
      {
        worker: string;
        previous: bigint;
        stars: number;
        reviews: bigint;
        seconds: number;
        accepted: bigint;
      }[]
    >`
 SELECT assignedWorkerId worker,SUM(status='done' AND userId=${o.userId}) previous,
 SUM(rating) stars,COUNT(rating) reviews,
 SUM(GREATEST(0,TIMESTAMPDIFF(SECOND,DATE_SUB(STR_TO_DATE(assignedAt,'%Y.%m.%d %H:%i'),INTERVAL 8 HOUR),acceptedAt))) seconds,
 COUNT(acceptedAt) accepted FROM biz_orders
 WHERE assignedWorkerId IS NOT NULL AND status IN ('done','pendingDone') AND createdAt>=${new Date(Date.now() - 30 * 86400000)}
 GROUP BY assignedWorkerId`;
    const rows = await this.db.bizOrder.findMany({
      select: {
        assignedWorkerId: true,
        id: true,
        status: true,
        userId: true,
        rating: true,
        acceptedAt: true,
        assignedAt: true,
        startedAt: true,
        submittedAt: true,
        refundedAt: true,
        pausedMs: true,
        pausedAt: true,
        carriedMs: true,
        durationMin: true,
        pauseBy: true,
        pauseReason: true,
        appointment: true
      },
      where: {
        assignedWorkerId: { not: null },
        status: { in: ["pendingTake", "serving"] }
      }
    });
    const stats: Record<
      string,
      {
        jobs: number;
        previous: number;
        stars: number;
        reviews: number;
        seconds: number;
        accepted: number;
        conflict: boolean;
      }
    > = Object.create(null);
    for (const h of history)
      stats[h.worker] = {
        jobs: 0,
        conflict: false,
        previous: Number(h.previous || 0),
        stars: Number(h.stars || 0),
        reviews: Number(h.reviews),
        seconds: Number(h.seconds || 0),
        accepted: Number(h.accepted)
      };
    const a = windowOf(o);
    for (const row of rows) {
      if (!row.assignedWorkerId || row.id === id) continue;
      const t = (stats[row.assignedWorkerId] ??= {
        jobs: 0,
        previous: 0,
        stars: 0,
        reviews: 0,
        seconds: 0,
        accepted: 0,
        conflict: false
      });
      if (["pendingTake", "serving"].includes(row.status)) {
        t.jobs++;
        const b = windowOf(row);
        if (a.start < (b.end ?? Infinity) && b.start < (a.end ?? Infinity)) t.conflict = true;
      }
    }
    return ok(stats);
  }
}
