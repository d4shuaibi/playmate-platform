import Taro from "@tarojs/taro";
import { fetchMiniOrders, type MiniOrder } from "./orders";

import { request } from "./http";
import { getToken } from "../utils/session";
import { apiPaths } from "./api-paths";

const pendingKey = (id: string) => "playmate.orders.pendingRead." + id;
const legacyKey = (id: string) => "playmate.refund.read." + id;
const pending = new Map<string, Record<string, string>>();
function load(userId: string) {
  const cached = pending.get(userId);
  if (cached) return cached;
  const entries: Record<string, string> = {};
  try {
    Object.assign(
      entries,
      Taro.getStorageSync(legacyKey(userId)) || {},
      Taro.getStorageSync(pendingKey(userId)) || {}
    );
  } catch {
    console.warn("未能读取订单已读记录");
  }
  pending.set(userId, entries);
  return entries;
}
function save(userId: string, entries: Record<string, string>) {
  try {
    Taro.setStorageSync(pendingKey(userId), entries);
    Taro.removeStorageSync(legacyKey(userId));
  } catch {
    console.warn("未能保存待同步的订单已读记录");
  }
}

const syncing = new Map<string, Promise<boolean>>();
export const waitForOrderReads = () => Promise.all(syncing.values());

export function syncOrderReads(userId: string): Promise<boolean> {
  const token = getToken();
  const entries = load(userId);
  const active = syncing.get(userId);
  if (active) return active;
  if (!token || !Object.keys(entries).length) return Promise.resolve(false);
  const task = (async () => {
    let changed = false;
    try {
      while (getToken() === token) {
        const items = Object.entries(entries)
          .slice(0, 100)
          .map(([id, state]) => ({ id, state }));
        if (!items.length) break;
        await request(apiPaths.miniMe + "/orders/read", { method: "POST", body: { items } });
        changed = true;
        for (const { id, state } of items) if (entries[id] === state) delete entries[id];
        save(userId, entries);
      }
    } catch {
      console.warn("订单已读记录将在下次进入个人中心时重试");
    }
    return changed;
  })().finally(() => syncing.delete(userId));
  syncing.set(userId, task);
  return task;
}

export function markOrdersRead(items: MiniOrder[]) {
  const userId = items[0]?.userId;
  if (!userId) return;
  const entries = load(userId);
  for (const order of items) {
    if (order.userId !== userId) continue;
    if (isRefund(order)) entries[order.id] = order.refundStatus;
    else if (order.status !== "cancelled" && order.status !== "done")
      entries[order.id] = order.status + ":" + order.refundStatus;
  }
  if (!Object.keys(entries).length) return;
  save(userId, entries);
  void syncOrderReads(userId);
}

const isRefund = (item: MiniOrder) =>
  item.refundStatus === "pending" || item.refundStatus === "approved";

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
