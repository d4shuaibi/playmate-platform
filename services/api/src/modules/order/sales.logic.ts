import { BadRequestException, ConflictException } from "@nestjs/common";
import type { BizOrder, WorkerCredit } from "@prisma/client";
import { chinaDay } from "../worker/worker-ledger";

export const check = (ok: unknown, message: string) => {
  if (!ok) throw new BadRequestException(message);
};
export function field(value: unknown, max = 100, optional = false) {
  const s = typeof value === "string" ? value.trim() : "";
  check((optional || s.length) && s.length <= max, "信息缺失或长度超限");
  return s;
}
export function fen(value: unknown, zero = false) {
  check(
    typeof value === "number" &&
      Number.isSafeInteger(value) &&
      value >= Number(!zero) &&
      value <= 2147483647,
    "金额必须是有效的整数分"
  );
  return Number(value);
}
export function dayOf(val: unknown) {
  const day = field(val, 10),
    date = new Date(day + "T00:00:00+08:00");
  check(
    /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(+date) && chinaDay(+date) === day,
    "日期无效"
  );
  return date;
}
export function period(from: string, to: string) {
  const gte = dayOf(from),
    lt = new Date(+dayOf(to) + 86400000);
  check(lt > gte && +lt - +gte <= 366 * 86400000, "请选择不超过366天的日期范围");
  return { gte, lt };
}
// 核销只接收已通过平台验签的查单结果。实际金额、交易身份和付款时间缺一不可。
export function checkReceipt(
  result: Record<string, unknown>,
  row: Pick<BizOrder, "createdAt" | "amount" | "codePayment" | "status">,
  trade: string,
  tx: string,
  mch: string
) {
  const amount = result.amount as { total?: number; currency?: string } | undefined;
  const paid = new Date(String(result.success_time));
  if (
    !row.codePayment ||
    row.status !== "pendingPay" ||
    !mch ||
    result.mchid !== mch ||
    result.trade_state !== "SUCCESS" ||
    result.out_trade_no !== trade ||
    result.transaction_id !== tx ||
    amount?.currency !== "CNY" ||
    amount.total !== row.amount.times(100).toNumber() ||
    !Number.isFinite(+paid) ||
    +paid < Math.floor(+row.createdAt / 1000) * 1000 ||
    +paid > Date.now() + 60000
  )
    throw new ConflictException("微信交易状态、商户、单号、金额或时间不匹配，未入账");
  return paid;
}
export type Movement = {
  orderId: string;
  orderNo: string;
  at: Date;
  kind: string;
  actor: string;
  source: string;
  channel: string;
  ref: string;
  income: number;
  refund: number;
  earned: number;
  worker: number;
  fee: number;
  staff: number;
  other: number;
};
export const sums = () => ({
  income: 0,
  refund: 0,
  earned: 0,
  worker: 0,
  fee: 0,
  staff: 0,
  other: 0
});
export function total(m: ReturnType<typeof sums>) {
  return {
    ...m,
    net: m.income - m.refund,
    margin: m.earned - m.worker,
    profit: m.earned - m.worker - m.fee - m.staff - m.other
  };
}
// 收付按交易日，利润按结单、冲回和成本发生日。押金单抵也是打手所得的一部分。
export function accrual(
  c: Pick<WorkerCredit, "net" | "deposit">,
  paidFen: number,
  reverse = false
) {
  const sign = reverse ? -1 : 1;
  return { earned: sign * paidFen, worker: sign * (Number(c.net) + Number(c.deposit)) };
}
export function aggregate(events: Movement[]) {
  const stats = sums();
  for (const row of events)
    for (const key of Object.keys(stats) as (keyof typeof stats)[]) stats[key] += row[key];
  return total(stats);
}
