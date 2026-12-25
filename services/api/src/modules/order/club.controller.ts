import { own } from "./desk";
import { qualityStats } from "./ops";
import { AuthTokenService } from "../auth/auth-token.service";
import { settings, timing, conversation, activity } from "./service-center";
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
    if (staff) {
      const ticket = await tx.serviceTicket.findUniqueOrThrow({ where: { id } });
      await own(tx, ticket.orderId, author);
      if (b.version && b.version !== ticket.updatedAt.toISOString())
        throw new ConflictException("工单有新消息，请刷新");
      await tx.deskLog.create({
        data: { actor: author, orderId: ticket.orderId, kind: "回复工单", text: id }
      });
    }
    const result = await tx.serviceTicket.updateMany({
      where: {
        id,
        updatedAt: staff && b.version ? new Date(clean(b.version)) : undefined,
        userId: staff ? undefined : author,
        state: { not: "closed" }
      },
      data: {
        state: staff ? (b.close === true ? "closed" : "answered") : "open",
        updatedAt: new Date()
      }
    });
    if (!result.count) throw new ConflictException("工单已关闭或不可访问");
    if (staff) {
      const ticket = await tx.serviceTicket.findUniqueOrThrow({ where: { id } });
      await tx.opsEvent.create({
        data: {
          userId: ticket.userId,
          side: "user",
          category: "ticket",
          title: "客服已回复 · " + ticket.subject,
          target: ticket.orderId
        }
      });
    }
    await tx.ticketMessage.create({ data: { author, staff, ticketId: id, text: message } });
  });
  return ok(true);
}

async function roster(db: PrismaService, uid: string, q: Input) {
  const mode = clean(q.mode),
    keyword = clean(q.keyword).slice(0, 40),
    id = clean(q.id);
  const offset = page(q.offset);
  const fav = !uid
    ? []
    : await db.clubFavorite.findMany({
        where: { userId: uid, kind: "worker" },
        select: { target: true }
      });
  const ids = fav.map((f) => f.target);
  const recent =
    mode === "recent" && uid
      ? await db.bizOrder.groupBy({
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
  const rows = await db.workerAccount.findMany({
    where: {
      ...(clean(q.map) ? { publicProfile: { maps: { contains: clean(q.map).slice(0, 40) } } } : {}),
      ...(clean(q.service) || clean(q.platform)
        ? {
            services: {
              some: {
                ...(["pc", "mobile"].includes(clean(q.platform))
                  ? { gamePlatform: clean(q.platform) as "pc" | "mobile" }
                  : {}),
                product: {
                  name: { contains: clean(q.service).slice(0, 40) },
                  status: "enabled",
                  category: { disabled: false }
                }
              }
            }
          }
        : {}),
      status: "active",
      exitState: "",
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
      certifications: true,
      acceptedJobs: true,
      declinedJobs: true,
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
  const stats = await db.bizOrder.groupBy({
    by: ["assignedWorkerId"],
    where,
    _avg: { rating: true },
    _count: { _all: true, rating: true }
  });
  const state = await activity(
    db,
    rows.map((w) => w.userId)
  );
  const metrics = id
    ? (
        await qualityStats(
          db,
          rows.map((w) => w.userId)
        )
      )[0]
    : undefined;
  const reviews = id
    ? await db.bizOrder.findMany({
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
        ...state(w.userId),
        quality: metrics
          ? {
              recent: Number(metrics.recent),
              good: Number(metrics.rated)
                ? Math.round((Number(metrics.positive) * 100) / Number(metrics.rated))
                : null,
              repeat: Number(metrics.buyers)
                ? Math.round((Number(metrics.repeaters) * 100) / Number(metrics.buyers))
                : null,
              hours: Number(metrics.hours).toFixed(1),
              issues: Number(metrics.issues)
            }
          : undefined,
        certifications: w.certifications ?? [],
        acceptance:
          w.acceptedJobs + w.declinedJobs
            ? Math.round((100 * w.acceptedJobs) / (w.acceptedJobs + w.declinedJobs))
            : null,
        maps: p?.maps,
        skills: p?.skills,
        voice: p?.voice,
        serviceHours: p?.serviceHours,
        experience: p?.experience,
        bio: p?.bio,
        grade: w.grade,
        away: w.presenceMode === "away",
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

@Controller("mini/public")
export class PublicServiceController {
  constructor(
    private db: PrismaService,
    private tokens: AuthTokenService
  ) {}
  @Get("workers") list(@Query() q: Input) {
    return roster(this.db, "", { ...q, mode: q.mode === "online" ? "online" : "all" });
  }
  @Get("product") async product(
    @Query("id") id: string,
    @Req() req?: { headers?: { authorization?: string } }
  ) {
    let viewer = "";
    const auth = req?.headers?.authorization;
    if (auth?.startsWith("Bearer ")) {
      try {
        viewer = this.tokens.verifyAccessToken(auth.slice(7)).sub;
      } catch {
        viewer = "";
      }
    }
    const p = await this.db.product.findFirst({
      where: { id: clean(id), status: "enabled", category: { disabled: false } },
      include: { category: true }
    });
    if (!p) throw new BadRequestException("商品已下架");
    const where: Prisma.BizOrderWhereInput = {
      productId: p.id,
      status: "done",
      refundStatus: { in: ["none", "rejected"] },
      rating: { not: null }
    };
    const [reviews, total, good, workers] = await Promise.all([
      this.db.bizOrder.findMany({
        where,
        select: { rating: true, review: true, completedAt: true },
        orderBy: { completedAt: "desc" },
        take: 50
      }),
      this.db.bizOrder.count({ where }),
      this.db.bizOrder.count({ where: { ...where, rating: { gte: 4 } } }),
      this.db.workerAccount.findMany({
        where: {
          joinStatus: "approved",
          status: "active",
          presenceMode: "online",
          services: {
            some: {
              productId: p.id,
              gamePlatform: p.category.gamePlatform,
              gameName: p.category.gameName
            }
          }
        },
        select: { id: true, userId: true, publicProfile: { select: { workerNickname: true } } }
      })
    ]);
    const busy = await this.db.bizOrder.findMany({
      where: {
        assignedWorkerId: { in: workers.map((w) => w.userId) },
        status: { in: ["pendingTake", "serving"] },
        refundStatus: { in: ["none", "rejected"] }
      },
      select: { assignedWorkerId: true }
    });
    const free = workers.filter(
      (w) => w.userId !== viewer && !busy.some((b) => b.assignedWorkerId === w.userId)
    );
    return ok({
      reviews,
      total,
      good,
      free: free.length,
      workers: free
        .slice(0, 4)
        .map((w) => ({ id: w.id, name: w.publicProfile?.workerNickname || "认证打手" }))
    });
  }
}
@Controller("mini/club")
@UseGuards(MiniAuthGuard)
export class ClubMiniController {
  constructor(
    private db: PrismaService,
    private alerts: OrderAlerts
  ) {}
  @Get("workers") async workers(@Req() r: Mini, @Query() q: Input) {
    return roster(this.db, r.miniAuth.sub, q);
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
    return ok(
      products.map((p) => ({
        ...p,
        reduced:
          (fav.find((f) => f.target === p.id)?.priceFen ?? 0) > Math.round(Number(p.price) * 100),
        price: Number(p.price)
      }))
    );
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
    await this.db.clubFavorite.createMany({
      data: [
        {
          ...key,
          priceFen:
            key.kind === "product"
              ? Math.round(
                  Number((await this.db.product.findUnique({ where: { id: key.target } }))?.price) *
                    100
                )
              : null
        }
      ],
      skipDuplicates: true
    });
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
    const locked = await this.db.bizOrder.findMany({
      where: {
        userId,
        status: "pendingPay",
        id: { in: coupons.flatMap((c) => (c.orderId ? [c.orderId] : [])) }
      },
      select: { id: true }
    });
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
      past: coupons
        .filter((c) => c.orderId || c.expiresAt <= new Date())
        .map((c) => ({
          label: c.label,
          amount: c.amount,
          state: !c.orderId
            ? "已过期"
            : locked.some((o) => o.id === c.orderId)
              ? "待付款锁定"
              : "已使用"
        })),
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
    await this.db.$transaction(async (tx) => {
      const current = await tx.bizOrder.findUniqueOrThrow({ where: { id: orderId } });
      await tx.bizOrder.update({
        where: { id: orderId, updatedAt: current.updatedAt },
        data: { updatedAt: new Date(Math.max(Date.now(), +current.updatedAt + 1)) }
      });
      await tx.serviceTicket.create({
        data: {
          userId,
          orderId,
          subject,
          messages: { create: { author: userId, staff: false, text: text(b.text) } }
        }
      });
    });
    return ok(true);
  }

  @Get("home") async home(@Req() r: Mini) {
    const userId = r.miniAuth.sub;
    const [active, last, frequent, favorites, expiring, offers, count] = await Promise.all([
      this.db.bizOrder.findMany({
        where: {
          userId,
          OR: [
            { status: { in: ["pendingPay", "pendingTake", "serving", "pendingDone"] } },
            { refundStatus: "pending" }
          ]
        },
        orderBy: { updatedAt: "desc" },
        select: { id: true, serviceTitle: true, status: true, refundStatus: true },
        take: 3
      }),
      this.db.bizOrder.findFirst({
        where: {
          userId,
          status: "done",
          refundStatus: { in: ["none", "rejected"] },
          assignedWorkerId: { not: null }
        },
        orderBy: { completedAt: "desc" },
        select: { id: true, workerName: true, assignedWorkerId: true, productId: true }
      }),
      this.db.bizOrder.groupBy({
        by: ["productId"],
        where: {
          userId,
          status: "done",
          refundStatus: { in: ["none", "rejected"] },
          productId: { not: null }
        },
        _count: { productId: true },
        orderBy: { _count: { productId: "desc" } },
        take: 3
      }),
      this.db.clubFavorite.findMany({ where: { userId } }),
      this.db.clubCoupon.count({
        where: {
          userId,
          orderId: null,
          expiresAt: { gt: new Date(), lt: new Date(Date.now() + 259200000) }
        }
      }),
      config(this.db),
      this.db.clubCoupon.count({ where: { userId } })
    ]);
    const [products, online, partner] = await Promise.all([
      this.db.product.findMany({
        where: {
          id: {
            in: [
              ...frequent.map((f) => f.productId!),
              ...favorites.filter((f) => f.kind === "product").map((f) => f.target)
            ]
          },
          status: "enabled",
          category: { disabled: false },
          soldOut: false
        },
        select: { id: true, name: true, price: true }
      }),
      this.db.workerAccount.count({
        where: {
          id: { in: favorites.filter((f) => f.kind === "worker").map((f) => f.target) },
          status: "active",
          joinStatus: "approved",
          presenceMode: "online"
        }
      }),
      last
        ? this.db.workerAccount.findFirst({
            where: { userId: last.assignedWorkerId!, status: "active", joinStatus: "approved" },
            select: { id: true, presenceMode: true }
          })
        : null
    ]);
    return ok({
      active,
      online,
      expiring,
      welfare: offers.enabled || count > 0,
      partner:
        last && partner
          ? {
              id: partner.id,
              name: last.workerName,
              online: partner.presenceMode === "online",
              productId: last.productId,
              order: last.id
            }
          : null,
      frequent: products.filter((p) => frequent.some((f) => f.productId === p.id)),
      deals: products.filter((p) =>
        favorites.some(
          (f) =>
            f.kind === "product" &&
            f.target === p.id &&
            (f.priceFen ?? 0) > Math.round(Number(p.price) * 100)
        )
      ).length
    });
  }
  @Get("returned") async returned(@Req() r: Mini, @Query("id") id: string) {
    const order = await this.db.bizOrder.findFirst({
      where: { id: clean(id), userId: r.miniAuth.sub, refundStatus: "approved" }
    });
    if (!order?.couponId) return ok("");
    const c = await this.db.clubCoupon.findUnique({ where: { id: order.couponId } });
    return ok(
      !c || c.orderId === order.id
        ? "未返还，请核对券有效期"
        : c.orderId
          ? "已返还并再次使用"
          : c.expiresAt <= new Date()
            ? "优惠券已过期"
            : "已返还至会员与福利"
    );
  }
  @Get("timing") async policy() {
    return ok(await settings(this.db));
  }
  @Get("notes") async notes(@Req() r: Mini, @Query("id") id: string) {
    return ok(await conversation(this.db, clean(id), r.miniAuth.sub));
  }
  @Post("notes") async send(@Req() r: Mini, @Body() b: Input) {
    return ok(await conversation(this.db, clean(b.id), r.miniAuth.sub, text(b.text)));
  }
  @Post("urge") async urge(@Req() r: Mini, @Body() b: Input) {
    const now = new Date(),
      limit = new Date(now.getTime() - 60000);
    const result = await this.db.bizOrder.updateMany({
      where: {
        id: clean(b.id),
        userId: r.miniAuth.sub,
        status: "pendingTake",
        needsChoice: false,
        refundStatus: { in: ["none", "rejected"] },
        OR: [{ nudgedAt: null }, { nudgedAt: { lt: limit } }]
      },
      data: { nudgedAt: now }
    });
    if (!result.count) throw new ConflictException("请间隔一分钟再催单，或刷新订单状态");
    return ok(true);
  }
  @Get("partner") async partner(@Req() r: Mini, @Query("id") id: string) {
    const row = await this.db.bizOrder.findFirst({
      where: { id: clean(id), userId: r.miniAuth.sub }
    });
    if (!row?.assignedWorkerId) return ok(null);
    const w = await this.db.workerAccount.findFirst({
      where: { userId: row.assignedWorkerId, status: "active", joinStatus: "approved" },
      select: { id: true }
    });
    return ok(w?.id ?? null);
  }
  @Get("alerts") alert() {
    return ok(this.alerts.template());
  }
  @Post("alerts") async subscribe(@Req() r: Mini, @Body() b: Input) {
    return ok(
      await this.alerts.register(
        r.miniAuth.sub,
        clean(b.id),
        clean(b.templateId),
        clean(b.milestone) || "next"
      )
    );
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

  @Get("timing") @RequireAdminPermissions("order.write") async policy() {
    return ok(await settings(this.db));
  }
  @Post("timing") @RequireAdminPermissions("order.write") async configure(
    @Req() r: Staff,
    @Body() b: Input
  ) {
    const data = { operator: r.adminAuth.sub, rules: timing(b) };
    await this.db.clubConfig.upsert({
      where: { id: "dispatch" },
      create: { id: "dispatch", ...data },
      update: data
    });
    return ok(data.rules);
  }
  @Get("notes") @RequireAdminPermissions("order.read") async messages(@Query("id") id: string) {
    return ok(
      await this.db.serviceNote.findMany({
        where: { orderId: clean(id) },
        take: 200,
        orderBy: { createdAt: "desc" }
      })
    );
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
