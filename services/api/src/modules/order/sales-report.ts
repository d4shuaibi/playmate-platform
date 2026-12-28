import { PrismaService } from "../../prisma/prisma.service";
import { funds } from "./reconcile";
import { aggregate, accrual, period, sums, total, type Movement } from "./sales.logic";
import { chinaDay } from "../worker/worker-ledger";

export async function salesReport(db: PrismaService, from: string, to: string) {
  const range = period(from, to),
    inside = (d: Date | null) => d && d >= range.gte && d < range.lt;
  const [payments, credits, costs, quotes, wallet] = await Promise.all([
    db.bizOrder.findMany({
      where: { OR: [{ paidAt: range }, { refundedAt: range }] },
      select: { id: true }
    }),
    db.workerCredit.findMany({
      where: { OR: [{ createdAt: range }, { reversedAt: range }] },
      select: { orderId: true, createdAt: true, reversedAt: true, net: true, deposit: true }
    }),
    db.saleCost.findMany({
      where: { day: { gte: from, lte: to } },
      orderBy: { createdAt: "desc" }
    }),
    db.deskQuote.findMany({
      where: { createdAt: range },
      select: { actor: true, orderId: true, source: true, channel: true }
    }),
    funds(db)
  ]);
  const ids = [
    ...new Set([
      ...payments.map((x) => x.id),
      ...credits.map((x) => x.orderId),
      ...costs.map((x) => x.orderId || "")
    ])
  ].filter(Boolean);
  const read = (batch: string[]) =>
    db.bizOrder.findMany({
      where: { id: { in: batch } },
      select: {
        id: true,
        userId: true,
        orderNo: true,
        paidAmount: true,
        paidAt: true,
        refundedAt: true,
        refundProviderId: true,
        wxTransactionId: true,
        merchantTradeNo: true,
        refundBy: true,
        dispatchBy: true,
        cashier: true,
        payMethod: true,
        status: true,
        refundStatus: true,
        serviceTitle: true,
        discountFen: true,
        deskQuote: { select: { actor: true, source: true, channel: true } }
      }
    });
  const rows: Awaited<ReturnType<typeof read>> = [];
  for (let i = 0; i < ids.length; i += 500) rows.push(...(await read(ids.slice(i, i + 500))));
  const byId = new Map(rows.map((o) => [o.id, o]));
  const events: Movement[] = [];
  function push(
    orderId: string,
    at: Date,
    kind: string,
    ref: string,
    values: Partial<ReturnType<typeof sums>>
  ) {
    const order = byId.get(orderId),
      q = order?.deskQuote;
    events.push({
      orderId,
      orderNo: order?.orderNo || "",
      at,
      kind,
      ref,
      actor: q?.actor || "自主下单",
      source: q?.source || "自主",
      channel: q?.channel || order?.payMethod || "",
      ...sums(),
      ...values
    });
  }
  for (const o of rows) {
    const income = o.paidAmount.times(100).toNumber();
    if (o.paidAt && inside(o.paidAt))
      push(o.id, o.paidAt, "收款", o.wxTransactionId || "", { income });
    if (o.refundedAt && inside(o.refundedAt))
      push(o.id, o.refundedAt, "退款", o.refundProviderId || "", { refund: income });
  }
  for (const c of credits) {
    const paid = byId.get(c.orderId)?.paidAmount.times(100).toNumber();
    if (!paid) continue;
    if (inside(c.createdAt)) push(c.orderId, c.createdAt, "结单", "", accrual(c, paid));
    if (c.reversedAt && inside(c.reversedAt))
      push(c.orderId, c.reversedAt, "收益冲回", "", accrual(c, paid, true));
  }
  for (const x of costs)
    push(x.orderId || "", new Date(x.day + "T00:00:00+08:00"), x.kind, x.memo, {
      [x.kind === "支付手续费" ? "fee" : x.kind === "客服成本" ? "staff" : "other"]: x.fen
    });
  events.sort((a, b) => +b.at - +a.at);
  const grouped = new Map<string, Movement[]>(),
    employees = new Map<
      string,
      {
        actor: string;
        quotes: number;
        confirmed: number;
        paid: number;
        refunds: number;
        income: number;
        refund: number;
      }
    >();
  const buyers = new Map<string, Set<string>>();
  const staff = (actor: string) => {
    let v = employees.get(actor);
    if (!v) {
      v = { actor, quotes: 0, confirmed: 0, paid: 0, refunds: 0, income: 0, refund: 0 };
      employees.set(actor, v);
    }
    return v;
  };
  for (const q of quotes) {
    const s = staff(q.actor);
    s.quotes++;
    if (q.orderId) s.confirmed++;
  }
  for (const e of events) {
    const list = grouped.get(e.orderId) || [];
    list.push(e);
    grouped.set(e.orderId, list);
    if (e.income || e.refund) {
      const s = staff(e.actor);
      if (e.income) {
        s.paid++;
        const id = byId.get(e.orderId)?.userId;
        if (id) {
          const set = buyers.get(e.actor) || new Set<string>();
          set.add(id);
          buyers.set(e.actor, set);
        }
      }
      if (e.refund) s.refunds++;
      s.income += e.income;
      s.refund += e.refund;
    }
  }
  const orders = rows.map((o) => ({
    ...o,
    userId: undefined,
    paidAmount: undefined,
    actor: o.deskQuote?.actor || "自主下单",
    source: o.deskQuote?.source || "自主",
    ...aggregate(grouped.get(o.id) || [])
  }));
  // 尚在退款审核的订单已全额预留，押金中对应的单抵部分不能再次预留。
  const held = await db.workerCredit.aggregate({
    where: { state: "held" },
    _sum: { deposit: true }
  });
  const required =
    wallet.reserve +
    wallet.waiting +
    wallet.approved +
    wallet.unclaimed +
    Math.max(0, wallet.depositHeld - Number(held._sum.deposit || 0));
  return {
    from,
    to,
    today: chinaDay(Date.now()),
    wallet: {
      available: wallet.available,
      asOf: wallet.asOf,
      reserve: wallet.reserve,
      required,
      free: wallet.available === null ? null : wallet.available - required
    },
    summary: aggregate(events),
    events,
    orders,
    costs,
    employees: [...employees.values()].map((s) => ({
      ...s,
      buyers: buyers.get(s.actor)?.size || 0
    })),
    unallocated: total(aggregate(grouped.get("") || [])).profit
  };
}
