import { BadRequestException, ConflictException } from "@nestjs/common";
import { randomBytes } from "crypto";
import type { BizOrder, Prisma } from "@prisma/client";

type Db = Prisma.TransactionClient;
export const defaults = {
  enabled: false,
  campaign: "",
  coupon: 0,
  minimum: 0,
  days: 0,
  welcome: 0,
  welcomeMinimum: 0,
  silverBonus: 0,
  goldBonus: 0,
  pointsPerYuan: 0,
  exchangePoints: 0,
  exchangeFen: 0,
  invitePoints: 0,
  inviteMinimum: 0,
  silver: 0,
  gold: 0
};
export function rules(raw: unknown) {
  const cfg = { ...defaults };
  const r = (raw ?? {}) as Record<string, unknown>;
  for (const k of Object.keys(cfg) as (keyof typeof defaults)[]) {
    if (k === "campaign" || k === "enabled") continue;
    const v = Number(r[k] ?? 0);
    if (!Number.isSafeInteger(v) || v < 0 || v > 100000000)
      throw new BadRequestException("请核对运营数值");
    cfg[k] = v;
  }
  cfg.campaign = String(r.campaign ?? "").trim();
  cfg.enabled = r.enabled === true;
  if (
    cfg.days > 3650 ||
    cfg.pointsPerYuan + Math.max(cfg.silverBonus, cfg.goldBonus) > 100 ||
    (cfg.silverBonus && !cfg.silver) ||
    (cfg.goldBonus && !cfg.gold) ||
    (cfg.gold && cfg.silverBonus > cfg.goldBonus) ||
    cfg.campaign.length > 32 ||
    (cfg.gold && cfg.gold <= cfg.silver)
  )
    throw new BadRequestException("请核对活动名称、有效期、积分倍率和等级门槛");
  if (
    cfg.enabled &&
    ((cfg.coupon && !cfg.campaign) ||
      ((cfg.coupon || cfg.welcome || cfg.exchangeFen) && !cfg.days) ||
      !!cfg.exchangePoints !== !!cfg.exchangeFen)
  )
    throw new BadRequestException("请完善活动名称、有效期及积分兑换配置");
  return cfg;
}
export const config = async (db: Db) =>
  rules((await db.clubConfig.findUnique({ where: { id: "main" } }))?.rules);
export async function member(db: Db, userId: string) {
  await db.clubMember.createMany({
    data: [{ userId, code: randomBytes(6).toString("hex").toUpperCase() }],
    skipDuplicates: true
  });
  return db.clubMember.findUniqueOrThrow({ where: { userId } });
}
export async function action(
  db: Db,
  userId: string,
  kind: string,
  code: string,
  expected?: Record<string, unknown>
) {
  const r = await config(db);
  if (!r.enabled) throw new ConflictException("活动暂未开放");
  await member(db, userId);
  const [m] = await db.$queryRaw<
    { inviter: string | null; firstOrder: string | null; code: string }[]
  >`SELECT inviter,firstOrder,code FROM ClubMember WHERE userId=${userId} FOR UPDATE`;
  if (kind === "bind" || kind === "welcome") {
    if (m.firstOrder || (await db.bizOrder.count({ where: { userId, paidAmount: { gt: 0 } } })))
      throw new ConflictException("仅限首次付款前参与");
  }
  if (kind === "bind") {
    const owner = await db.clubMember.findUnique({ where: { code } });
    if (
      !r.invitePoints ||
      !owner ||
      owner.userId === userId ||
      m.inviter ||
      owner.inviter === userId
    )
      throw new ConflictException("邀请码无效或已绑定");
    await db.clubMember.update({ where: { userId }, data: { inviter: owner.userId } });
    return;
  }
  const redeem = kind === "exchange",
    welcome = kind === "welcome";
  const amount = redeem ? r.exchangeFen : welcome ? r.welcome : r.coupon;
  if (!amount || !r.days || !["exchange", "welcome", "claim"].includes(kind))
    throw new ConflictException("该活动未开放");
  if (redeem && (expected?.cost !== r.exchangePoints || expected?.value !== r.exchangeFen))
    throw new ConflictException("兑换规则已变化，请刷新后确认");
  if (redeem && !/^[a-zA-Z0-9_-]{8,50}$/.test(code)) throw new BadRequestException("缺少兑换标识");
  const source = redeem ? "exchange:" + code : welcome ? "welcome" : "campaign:" + r.campaign;
  const coupon = await db.clubCoupon.create({
    data: {
      userId,
      source,
      label: redeem ? "积分兑换券" : welcome ? "新人专享券" : r.campaign,
      amount,
      minimum: redeem ? 0 : welcome ? r.welcomeMinimum : r.minimum,
      expiresAt: new Date(Date.now() + 86400000 * r.days)
    }
  });
  await db.opsEvent.create({
    data: {
      userId,
      side: "user",
      category: "coupon",
      title: coupon.label + "已到账",
      target: coupon.id
    }
  });
  if (redeem) {
    const used = await db.clubMember.updateMany({
      where: { userId, points: { gte: r.exchangePoints } },
      data: { points: { decrement: r.exchangePoints } }
    });
    if (!used.count) throw new ConflictException("积分不足");
    await db.clubMovement.create({
      data: { userId, event: "兑换", points: -r.exchangePoints, reference: coupon.id }
    });
  }
}

// 金额统一以分计算。只接受券 ID 和预期优惠，实付始终在下单事务内重算。
export async function reserve(
  db: Db,
  userId: string,
  orderId: string,
  couponId: string,
  price: number,
  expected: unknown
) {
  if (!couponId) return 0;
  const c = await db.clubCoupon.findUnique({ where: { id: couponId } });
  const total = Math.round(price * 100);
  if (!c || c.userId !== userId || c.minimum > total || c.amount >= total || c.amount !== expected)
    throw new ConflictException("优惠已变化或未满足使用条件，请刷新");
  const locked = await db.clubCoupon.updateMany({
    where: { id: c.id, userId, orderId: null, expiresAt: { gt: new Date() } },
    data: { orderId }
  });
  if (!locked.count) throw new ConflictException("优惠券已使用或过期");
  return c.amount;
}
export async function release(db: Db, id: string) {
  await db.clubCoupon.updateMany({
    where: { orderId: id, expiresAt: { gt: new Date() } },
    data: { orderId: null }
  });
}
async function move(db: Db, userId: string, event: string, reference: string, points: number) {
  if (!points) return;
  await db.clubMovement.create({ data: { userId, event, reference, points } });
  await db.clubMember.update({ where: { userId }, data: { points: { increment: points } } });
}
export async function settleClub(db: Db, row: BizOrder) {
  if (!row.userId) return;
  const userId = row.userId;
  const r = await config(db);
  if (!r.enabled) {
    await db.clubMember.updateMany({
      where: { userId, firstOrder: null, inviter: { not: null } },
      data: { firstOrder: row.id }
    });
    return;
  }
  const m = await member(db, userId);
  const fen = row.paidAmount.times(100).toNumber();
  const current = await db.clubMember.update({
    where: { userId },
    data: { spendFen: { increment: fen } }
  });
  const before = Number(current.spendFen) - fen;
  const bonus =
    r.gold && before >= r.gold ? r.goldBonus : r.silver && before >= r.silver ? r.silverBonus : 0;
  await db.bizOrder.update({
    where: { id: row.id },
    data: { clubSettledAt: new Date(), updatedAt: row.updatedAt }
  });
  await move(db, userId, "消费", row.id, Math.floor(fen / 100) * (r.pointsPerYuan + bonus));
  const first = await db.clubMember.updateMany({
    where: { userId, firstOrder: null },
    data: { firstOrder: row.id }
  });
  if (first.count && m.inviter && fen >= r.inviteMinimum)
    await move(db, m.inviter, "邀请", row.id, r.invitePoints);
}
export async function reverseClub(db: Db, row: BizOrder) {
  await release(db, row.id);
  if (!row.clubSettledAt || !row.userId) return;
  await db.clubMember.update({
    where: { userId: row.userId },
    data: { spendFen: { decrement: row.paidAmount.times(100).toNumber() } }
  });
  const entries = await db.clubMovement.findMany({
    where: { reference: row.id, event: { in: ["消费", "邀请"] } }
  });
  // 已兑换的奖励形成负余额，后续积分先抵扣。退款不重置首单资格。
  for (const e of entries) await move(db, e.userId, e.event + "冲回", row.id, -e.points);
}
