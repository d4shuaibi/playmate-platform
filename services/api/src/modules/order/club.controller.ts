import {
  Body,
  Controller,
  Get,
  Post,
  Query,
  Req,
  UseGuards,
  ForbiddenException,
  BadRequestException,
  ConflictException
} from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../../prisma/prisma.service";
import { MiniAuthGuard } from "../auth/mini-auth.guard";
import { AdminAuthGuard } from "../auth/admin-auth.guard";
import { AdminPermissionGuard } from "../auth/admin-permission.guard";
import { RequireAdminPermissions } from "../auth/admin-permission.decorator";
import { workerCode } from "../worker/public-profile";
import { action, member, rules, config } from "./club";
import { OrderAlerts } from "./order-alerts";
type Mini = { miniAuth: { sub: string } };
type Staff = { adminAuth: { sub: string } };
type Input = Record<string, unknown>;
const clean = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const ok = <T>(data: T) => ({ code: 0, message: "ok", data });
const text = (v: unknown) => {
  const s = clean(v);
  if (!s || s.length > 500) throw new BadRequestException("请填写 1～500 字");
  return s;
};
const page = (v: unknown) => Math.min(10000, Math.max(0, Math.floor(Number(v) || 0)));
const readMessages = {
  orderBy: { createdAt: "asc" as const },
  select: { text: true, staff: true, createdAt: true }
};
async function tickets(db: PrismaService, uid: string | undefined, q: Input) {
  const rows = await db.serviceTicket.findMany({
    where: {
      userId: uid,
      orderId: clean(q.orderId) || undefined,
      state: clean(q.state) || undefined
    },
    include: { messages: readMessages },
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    skip: page(q.offset),
    take: 20
  });
  const orders = await db.bizOrder.findMany({
    where: { id: { in: rows.map((t) => t.orderId) } },
    select: { id: true, orderNo: true, serviceTitle: true, status: true }
  });
  return ok(rows.map((t) => ({ ...t, order: orders.find((o) => o.id === t.orderId) })));
}
async function reply(db: PrismaService, author: string, staff: boolean, b: Input) {
  const id = clean(b.id),
    message = text(b.text);
  await db.$transaction(async (tx) => {
    const result = await tx.serviceTicket.updateMany({
      where: { id, userId: staff ? undefined : author, state: { not: "closed" } },
      data: {
        state: staff ? (b.close === true ? "closed" : "answered") : "open",
        updatedAt: new Date()
      }
    });
    if (!result.count) throw new ConflictException("工单已关闭或不可访问");
    await tx.ticketMessage.create({ data: { author, staff, ticketId: id, text: message } });
  });
  return ok(true);
}

@Controller("mini/club")
@UseGuards(MiniAuthGuard)
export class ClubMiniController {
  constructor(
    private db: PrismaService,
    private alerts: OrderAlerts
  ) {}
  @Get("workers") async workers(@Req() r: Mini, @Query() q: Input) {
    const uid = r.miniAuth.sub,
      mode = clean(q.mode),
      keyword = clean(q.keyword).slice(0, 40),
      id = clean(q.id);
    const offset = page(q.offset);
    const fav = await this.db.clubFavorite.findMany({
      where: { userId: uid, kind: "worker" },
      select: { target: true }
    });
    const ids = fav.map((f) => f.target);
    const recent =
      mode === "recent"
        ? await this.db.bizOrder.groupBy({
            by: ["assignedWorkerId"],
            where: {
              userId: uid,
              status: "done",
              refundStatus: { in: ["none", "rejected"] },
              assignedWorkerId: { not: null }
            },
            _max: { completedAt: true },
            orderBy: { _max: { completedAt: "desc" } },
            skip: offset,
            take: 20
          })
        : [];
    const recentIds = recent.map((w) => w.assignedWorkerId!);
    const rows = await this.db.workerAccount.findMany({
      where: {
        status: "active",
        joinStatus: "approved",
        userId: { not: uid, ...(mode === "recent" ? { in: recentIds } : {}) },
        id: id || (mode === "favorites" ? { in: ids } : undefined),
        ...(mode === "online" ? { presenceMode: "online" } : {}),
        ...(keyword
          ? {
              OR: [
                { publicProfile: { workerNickname: { contains: keyword } } },
                ...(/^DS[1-9]\d{4,8}$/i.test(keyword)
                  ? [{ publicProfile: { serial: Number(keyword.slice(2)) - 10000 } }]
                  : [])
              ]
            }
          : {})
      },
      select: {
        id: true,
        userId: true,
        grade: true,
        presenceMode: true,
        publicProfile: true,
        services: {
          select: {
            gameName: true,
            gamePlatform: true,
            product: {
              select: {
                id: true,
                name: true,
                price: true,
                status: true,
                soldOut: true,
                category: { select: { disabled: true, gameName: true, gamePlatform: true } }
              }
            }
          }
        }
      },
      orderBy: [{ presenceMode: "asc" }, { id: "asc" }],
      take: 20,
      skip: mode === "recent" ? 0 : offset
    });
    if (mode === "recent")
      rows.sort((a, b) => recentIds.indexOf(a.userId) - recentIds.indexOf(b.userId));
    const where: Prisma.BizOrderWhereInput = {
      assignedWorkerId: { in: rows.map((w) => w.userId) },
      status: "done",
      refundStatus: { in: ["none", "rejected"] }
    };
    const stats = await this.db.bizOrder.groupBy({
      by: ["assignedWorkerId"],
      where,
      _avg: { rating: true },
      _count: { _all: true, rating: true }
    });
    const reviews = id
      ? await this.db.bizOrder.findMany({
          where: { ...where, rating: { not: null } },
          select: { rating: true, review: true, completedAt: true, serviceTitle: true },
          orderBy: [{ completedAt: "desc" }, { id: "desc" }],
          take: 20,
          skip: page(q.reviewOffset)
        })
      : [];
    return ok({
      items: rows.map((w) => {
        const p = w.publicProfile,
          s = stats.find((a) => a.assignedWorkerId === w.userId);
        return {
          id: w.id,
          name: p?.workerNickname || "认证打手",
          workerCode: p ? workerCode(p.serial) : "",
          avatarUrl: p?.workerAvatar,
          bio: p?.bio,
          grade: w.grade,
          online: w.presenceMode === "online",
          album: id ? (p?.album ?? []) : [],
          favorite: ids.includes(w.id),
          completed: s?._count._all ?? 0,
          rating: s?._avg.rating ?? null,
          reviews: s?._count.rating ?? 0,
          products: w.services
            .filter(
              ({ product: a, gameName, gamePlatform }) =>
                a.status === "enabled" &&
                !a.category.disabled &&
                !a.soldOut &&
                a.category.gameName === gameName &&
                a.category.gamePlatform === gamePlatform
            )
            .map(({ product: a }) => ({
              id: a.id,
              name: a.name,
              price: Number(a.price),
              gameName: a.category.gameName,
              platform: a.category.gamePlatform
            }))
        };
      }),
      reviews,
      more: (mode === "recent" ? recent : rows).length === 20
    });
  }
  @Get("products") async products(@Req() r: Mini, @Query("id") id?: string) {
    const fav = await this.db.clubFavorite.findMany({
      where: { userId: r.miniAuth.sub, kind: "product", target: clean(id) || undefined },
      orderBy: { createdAt: "desc" }
    });
    const products = await this.db.product.findMany({
      where: {
        id: { in: fav.map((f) => f.target) },
        status: "enabled",
        category: { disabled: false }
      },
      select: { id: true, name: true, price: true, imageUrl: true, soldOut: true }
    });
    return ok(products.map((p) => ({ ...p, price: Number(p.price) })));
  }
  @Post("favorite") async favorite(@Req() r: Mini, @Body() b: Input) {
    const key = { userId: r.miniAuth.sub, kind: clean(b.kind), target: clean(b.id) };
    if (b.on !== true) {
      await this.db.clubFavorite.deleteMany({ where: key });
      return ok(false);
    }
    const valid =
      key.kind === "worker"
        ? await this.db.workerAccount.count({
            where: {
              id: key.target,
              status: "active",
              joinStatus: "approved",
              userId: { not: key.userId }
            }
          })
        : key.kind === "product"
          ? await this.db.product.count({
              where: { id: key.target, status: "enabled", category: { disabled: false } }
            })
          : 0;
    if (!valid) throw new BadRequestException("暂不可收藏");
    await this.db.clubFavorite.createMany({ data: [key], skipDuplicates: true });
    return ok(true);
  }
  @Get("wallet") async wallet(@Req() r: Mini) {
    const userId = r.miniAuth.sub;
    const [m, cfg, coupons, history, paid] = await Promise.all([
      member(this.db, userId),
      config(this.db),
      this.db.clubCoupon.findMany({ where: { userId }, orderBy: { createdAt: "desc" } }),
      this.db.clubMovement.findMany({
        where: { userId },
        take: 50,
        orderBy: { createdAt: "desc" }
      }),
      this.db.bizOrder.count({ where: { userId, paidAmount: { gt: 0 } } })
    ]);
    const spend = Number(m.spendFen);
    return ok({
      code: m.code,
      points: m.points,
      spend,
      bound: !!m.inviter,
      canBind: !paid && !m.inviter && !m.firstOrder,
      level:
        cfg.enabled && cfg.gold && spend >= cfg.gold
          ? "金牌会员"
          : cfg.enabled && cfg.silver && spend >= cfg.silver
            ? "银牌会员"
            : "普通会员",
      cfg,
      history: history.map(({ event, points, createdAt }) => ({ event, points, createdAt })),
      coupons: coupons.filter((c) => !c.orderId && c.expiresAt > new Date()),
      newcomer: !paid && !m.firstOrder && !coupons.some((c) => c.source === "welcome"),
      claimable: !coupons.some((c) => c.source === "campaign:" + cfg.campaign)
    });
  }
  @Post("reward") async reward(@Req() r: Mini, @Body() b: Input) {
    try {
      await this.db.$transaction((tx) =>
        action(tx, r.miniAuth.sub, clean(b.kind), clean(b.code).toUpperCase(), b)
      );
    } catch (e) {
      if ((e as { code?: string }).code === "P2002") throw new ConflictException("请勿重复领取");
      throw e;
    }
    return ok(true);
  }
  @Get("tickets") list(@Req() r: Mini, @Query() q: Input) {
    return tickets(this.db, r.miniAuth.sub, q);
  }
  @Post("tickets") async create(@Req() r: Mini, @Body() b: Input) {
    const userId = r.miniAuth.sub;
    if (b.id) return reply(this.db, userId, false, b);
    const orderId = clean(b.orderId);
    if (!(await this.db.bizOrder.count({ where: { userId, id: orderId } })))
      throw new ForbiddenException();
    const subject = text(b.subject).slice(0, 30);
    await this.db.serviceTicket.create({
      data: {
        userId,
        orderId,
        subject,
        messages: { create: { author: userId, staff: false, text: text(b.text) } }
      }
    });
    return ok(true);
  }
  @Get("alerts") alert() {
    return ok(this.alerts.template());
  }
  @Post("alerts") async subscribe(@Req() r: Mini, @Body() b: Input) {
    return ok(await this.alerts.register(r.miniAuth.sub, clean(b.id), clean(b.templateId)));
  }
}

@Controller("club")
@UseGuards(AdminAuthGuard, AdminPermissionGuard)
export class ClubAdminController {
  constructor(private db: PrismaService) {}
  @Get("tickets") @RequireAdminPermissions("order.read") list(@Query() q: Input) {
    return tickets(this.db, undefined, q);
  }
  @Post("tickets") @RequireAdminPermissions("order.dispatch") answer(
    @Req() r: Staff,
    @Body() b: Input
  ) {
    return reply(this.db, r.adminAuth.sub, true, b);
  }
  @Get("config") @RequireAdminPermissions("order.write") async read() {
    return ok(await config(this.db));
  }
  @Post("config") @RequireAdminPermissions("order.write") async save(
    @Req() r: Staff,
    @Body() b: Input
  ) {
    const data = { operator: r.adminAuth.sub, rules: rules(b) };
    await this.db.clubConfig.upsert({
      where: { id: "main" },
      create: { id: "main", ...data },
      update: data
    });
    return ok(data.rules);
  }
  @Get("rankings") @RequireAdminPermissions("order.write") async rankings(
    @Query("month") month: string
  ) {
    if (!/^20\d\d-(0[1-9]|1[0-2])$/.test(month)) throw new BadRequestException("月份格式错误");
    const start = new Date(month + "-01T00:00:00+08:00"),
      end = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 1, -8));
    const where: Prisma.BizOrderWhereInput = {
      status: "done",
      refundStatus: { in: ["none", "rejected"] },
      completedAt: { gte: start.toISOString(), lt: end.toISOString() }
    };
    const buyers = await this.db.bizOrder.groupBy({
      by: ["userId"],
      where: { ...where, userId: { not: null } },
      _count: { _all: true },
      _sum: { paidAmount: true },
      orderBy: { _sum: { paidAmount: "desc" } },
      take: 100
    });
    const workers = await this.db.bizOrder.groupBy({
      by: ["assignedWorkerId"],
      where: { ...where, assignedWorkerId: { not: null } },
      _count: { _all: true },
      _sum: { paidAmount: true },
      _avg: { rating: true },
      orderBy: { _count: { assignedWorkerId: "desc" } },
      take: 100
    });
    const users = await this.db.user.findMany({
      where: { id: { in: buyers.map((b) => b.userId!) } },
      select: { id: true, nickname: true }
    });
    const profiles = await this.db.workerAccount.findMany({
      where: { userId: { in: workers.map((w) => w.assignedWorkerId!) } },
      select: { userId: true, publicProfile: true }
    });
    return ok({
      buyers: buyers.map((b) => ({
        id: b.userId,
        name: users.find((u) => u.id === b.userId)?.nickname || "用户",
        count: b._count._all,
        total: Number(b._sum.paidAmount)
      })),
      workers: workers.map((w) => ({
        id: w.assignedWorkerId,
        name:
          profiles.find((p) => p.userId === w.assignedWorkerId)?.publicProfile?.workerNickname ||
          "认证打手",
        count: w._count._all,
        total: Number(w._sum.paidAmount),
        rating: w._avg.rating
      }))
    });
  }
}
