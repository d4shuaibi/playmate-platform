import Taro from "@tarojs/taro";
import { fetchMiniOrders, type MiniOrder } from "./orders";

const key = (userId: string) => "playmate.refund.read." + userId;
const isRefund = (item: MiniOrder) =>
  item.refundStatus === "pending" || item.refundStatus === "approved";

function read(userId: string): Record<string, string> {
  try {
    return Taro.getStorageSync(key(userId)) || {};
  } catch {
    return {};
  }
}

export function markRefundsRead(items: MiniOrder[]) {
  const first = items.find(isRefund);
  if (!first?.userId) return;
  const seen = read(first.userId);
  for (const item of items) {
    if (item.userId === first.userId && isRefund(item)) seen[item.id] = item.refundStatus;
  }
  try {
    Taro.setStorageSync(key(first.userId), seen);
  } catch {
    console.warn("未能保存售后已读状态");
  }
}

// 现有订单接口按履约状态筛选，退款状态独立。找到全部退款后提前结束分页。
export async function fetchRefunds(keyword = "") {
  const items = new Map<string, MiniOrder>();
  const first = await fetchMiniOrders({ keyword, page: 1, pageSize: 100 });
  const collect = (rows: MiniOrder[]) => {
    for (const row of rows) if (isRefund(row)) items.set(row.id, row);
  };
  collect(first.items);
  let offset = first.items.length;
  for (let page = 2; offset < first.total && items.size < first.counts.refundAfterSale; page++) {
    const data = await fetchMiniOrders({ keyword, page, pageSize: 100 });
    if (!data.items.length) break;
    collect(data.items);
    offset += data.items.length;
  }
  return { items: Array.from(items.values()), counts: first.counts };
}

export async function unreadRefunds(userId: string, total: number) {
  if (!total) return 0;
  const seen = read(userId);
  if (!Object.keys(seen).length) return total;
  const { items } = await fetchRefunds();
  return items.filter((item) => item.userId === userId && seen[item.id] !== item.refundStatus)
    .length;
}
