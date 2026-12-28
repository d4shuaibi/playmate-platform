import { BadRequestException } from "@nestjs/common";
import { PrismaService } from "../../prisma/prisma.service";
import { chinaDay } from "../worker/worker-ledger";
import { clean } from "./ops";
function windowFor(day: string) {
  const gte = new Date(day + "T00:00:00+08:00");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(+gte) || chinaDay(+gte) !== day)
    throw new BadRequestException("账单日期无效");
  return { gte, lt: new Date(+gte + 86400000) };
}
export async function funds(db: PrismaService) {
  const today = windowFor(chinaDay(Date.now()));
  const query = db.workerWithdrawal.groupBy({ by: ["status"], _sum: { amount: true } });
  const [
    received,
    open,
    pending,
    credits,
    cash,
    payouts,
    balance,
    alerts,
    last,
    broken,
    unpaid,
    returned
  ] = await db.$transaction([
    db.bizOrder.aggregate({ where: { paidAt: today }, _sum: { paidAmount: true } }),
    db.bizOrder.aggregate({
      where: {
        paidAmount: { gt: 0 },
        refundStatus: { in: ["none", "rejected"] },
        OR: [
          { status: { in: ["pendingTake", "serving", "pendingDone"] } },
          { paymentAlert: { not: null } }
        ]
      },
      _sum: { paidAmount: true }
    }),
    db.bizOrder.aggregate({ where: { refundStatus: "pending" }, _sum: { paidAmount: true } }),
    db.workerCredit.aggregate({ where: { state: { not: "reversed" } }, _sum: { deposit: true } }),
    db.workerDeposit.aggregate({ _sum: { amount: true } }),
    query,
    db.operationsAudit.findFirst({
      where: { kind: "balance" },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }]
    }),
    db.bizOrder.findMany({
      where: {
        OR: [
          { paymentAlert: { not: null }, refundStatus: { not: "approved" } },
          { refundStatus: "pending", refundError: { not: null } }
        ]
      },
      select: {
        id: true,
        orderNo: true,
        paymentAlert: true,
        refundError: true,
        refundPhase: true
      },
      take: 100,
      orderBy: { updatedAt: "desc" }
    }),
    db.operationsAudit.findFirst({ where: { kind: "bill" }, orderBy: { createdAt: "desc" } }),
    db.$queryRaw<
      { id: string; reason: string }[]
    >`SELECT c.orderId id,'分账金额或状态不符' reason FROM WorkerCredit c LEFT JOIN biz_orders o ON o.id=c.orderId WHERE o.id IS NULL OR c.gross<>c.net+c.fee+c.deposit OR c.gross<>ROUND(o.paidAmount*100)+o.discountFen OR c.fee<>FLOOR((c.gross*c.feePct+50)/100) OR (o.refundStatus='approved')<>(c.state='reversed') OR (o.refundStatus='pending')<>(c.state='held')
UNION ALL SELECT o.id,'已结单但缺少收益记录' FROM biz_orders o LEFT JOIN WorkerCredit c ON c.orderId=o.id WHERE o.status='done' AND o.paidAmount>0 AND c.id IS NULL
UNION ALL SELECT w.id,'提现明细或凭证不符' FROM WorkerWithdrawal w LEFT JOIN (SELECT withdrawalId,SUM(net) n FROM WorkerCredit WHERE withdrawalId IS NOT NULL GROUP BY withdrawalId) a ON w.id=a.withdrawalId LEFT JOIN WorkerPayoutProof p ON p.withdrawalId=w.id WHERE w.status IN ('pending','approved','paid') AND (COALESCE(a.n,0)<>w.amount+w.recovery OR (w.status='paid' AND p.withdrawalId IS NULL)) LIMIT 100`,
    db.workerCredit.aggregate({
      where: { withdrawalId: null, state: "valid" },
      _sum: { net: true }
    }),
    db.workerAccount.aggregate({ _sum: { refundedDeposit: true } })
  ]);
  const unfinished = open._sum.paidAmount?.times(100).toNumber() ?? 0,
    refunding = pending._sum.paidAmount?.times(100).toNumber() ?? 0;
  const reserve = unfinished + refunding;
  const available = balance ? Number((balance.detail as { fen: number }).fen) : null;
  const amount = (s: string) => Number(payouts.find((p) => p.status === s)?._sum.amount ?? 0);
  return {
    today: received._sum.paidAmount?.times(100).toNumber() ?? 0,
    unfinished,
    refunding,
    reserve,
    available,
    shortfall: available === null ? null : Math.max(0, reserve - available),
    asOf: balance?.createdAt,
    offset: Number(credits._sum.deposit ?? 0),
    cash: cash._sum.amount ?? 0,
    returned: Number(returned._sum.refundedDeposit ?? 0),
    depositHeld:
      Number(credits._sum.deposit ?? 0) +
      (cash._sum.amount ?? 0) -
      Number(returned._sum.refundedDeposit ?? 0),
    waiting: amount("pending"),
    approved: amount("approved"),
    paid: amount("paid"),
    unclaimed: Number(unpaid._sum.net ?? 0),
    alerts,
    broken,
    last: last?.detail
  };
}
function split(line: string) {
  const cells: string[] = [];
  let value = "",
    quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (quoted && line[i + 1] === '"') {
        value += ch;
        i++;
      } else quoted = !quoted;
    } else if (ch === "," && !quoted) {
      cells.push(value);
      value = "";
    } else value += ch;
  }
  if (quoted) throw new BadRequestException("账单行格式错误");
  return [...cells, value].map((c) => c.trim().replace(/^\x60/, "").trim());
}
export async function reconcile(db: PrismaService, actor: string, b: Record<string, unknown>) {
  if (process.env.NODE_ENV === "production" && !process.env.WECHAT_PAY_MCH_ID?.trim())
    throw new BadRequestException("请先配置微信商户号");
  const day = clean(b.day),
    range = windowFor(day),
    csv = clean(b.csv);
  if (!csv || csv.length > 10000000)
    throw new BadRequestException("请选择不超过1000万字符的交易账单");
  const lines = csv.split(/\r?\n/).filter((l) => l.trim()),
    headers = split(lines.shift() ?? "");
  for (const name of [
    "交易时间",
    "商户号",
    "商户订单号",
    "微信订单号",
    "交易状态",
    "商户退款单号",
    "微信退款单号",
    "退款状态"
  ])
    if (!headers.includes(name))
      throw new BadRequestException("请导入微信 ALL 交易账单 CSV，缺少" + name);
  const expected = new Map<string, { fen: number; tx: string; refund: string; provider: string }>();
  const orders = await db.bizOrder.findMany({
    where: { OR: [{ paidAt: range }, { refundedAt: range }] },
    select: {
      id: true,
      paidAt: true,
      refundedAt: true,
      paidAmount: true,
      merchantTradeNo: true,
      wxTransactionId: true,
      refundNo: true,
      refundProviderId: true
    }
  });
  for (const o of orders)
    for (const [prefix, time] of [
      ["支付", o.paidAt],
      ["退款", o.refundedAt]
    ] as const)
      if (time && chinaDay(+time) === day)
        expected.set(prefix + ":" + (o.merchantTradeNo || o.id), {
          fen: o.paidAmount.times(100).toNumber(),
          tx: o.wxTransactionId ?? "",
          refund: o.refundNo ?? "",
          provider: o.refundProviderId ?? ""
        });
  const issues: string[] = [],
    seen = new Set<string>();
  let count = 0,
    matched = 0,
    merchant = "";
  for (const line of lines) {
    const cols = split(line);
    if (cols[0] === "总交易单数") {
      const sum = split(lines[lines.indexOf(line) + 1] ?? "");
      if (!/^\d+$/.test(sum[0]) || Number(sum[0]) !== count)
        throw new BadRequestException("账单明细行数与微信汇总不符");
      break;
    }
    const get = (key: string) => cols[headers.indexOf(key)] ?? "";
    if (
      cols.length !== headers.length ||
      !get("商户号") ||
      !get("商户订单号") ||
      !get("微信订单号")
    )
      throw new BadRequestException("明细不完整，请导入原始账单");
    if (!merchant) merchant = get("商户号");
    if (
      merchant !== get("商户号") ||
      (process.env.WECHAT_PAY_MCH_ID && merchant !== process.env.WECHAT_PAY_MCH_ID)
    )
      throw new BadRequestException("商户号不一致");
    const refund = get("交易状态") === "REFUND" || !!get("商户退款单号");
    const key = (refund ? "退款:" : "支付:") + get("商户订单号");
    const time = refund ? get("退款成功时间") || get("交易时间") : get("交易时间");
    count++;
    if (time.slice(0, 10) !== day) {
      issues.push(key + " 日期不符，核对跨日记录");
      continue;
    }
    if ((refund ? get("退款状态") : get("交易状态")) !== "SUCCESS") {
      issues.push(key + " 非成功状态，需复核");
      continue;
    }
    const amount = refund
      ? get("申请退款金额") || get("退款金额")
      : get("订单金额") || get("应结订单金额") || get("总金额");
    if (!/^\d{1,10}(?:\.\d{1,2})?$/.test(amount) || (get("货币种类") && get("货币种类") !== "CNY"))
      throw new BadRequestException("金额或币种格式不支持");
    const ref = expected.get(key);
    if (seen.has(key)) issues.push(key + " 重复明细");
    else if (!ref) issues.push(key + " 本地缺失或跨日");
    else if (
      ref.tx !== get("微信订单号") ||
      (refund &&
        (!ref.refund ||
          !ref.provider ||
          ref.refund !== get("商户退款单号") ||
          ref.provider !== get("微信退款单号")))
    )
      issues.push(key + " 流水号不符");
    else if (Math.round(Number(amount) * 100) !== ref.fen)
      issues.push(key + " 金额不符，本地 " + ref.fen + " 分，账单 " + amount + " 元");
    else matched++;
    seen.add(key);
  }
  if (!count) throw new BadRequestException("未找到交易明细");
  for (const key of expected.keys()) if (!seen.has(key)) issues.push(key + " 微信账单缺失");
  const detail = { day, count, matched, issues, checkedAt: new Date().toISOString() };
  await db.operationsAudit.create({ data: { actor, kind: "bill", target: day, detail } });
  return detail;
}
