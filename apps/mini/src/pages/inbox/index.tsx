import { View, Text } from "@tarojs/components";
import { useDidShow } from "@tarojs/taro";
import { useRef, useState } from "react";
import { club, go, warn } from "../../services/club";
import { getRole } from "../../utils/role";
import { useVisibleRefresh } from "../../hooks/useVisibleRefresh";
type Item = {
  id: string;
  category: string;
  target: string;
  title: string;
  readAt?: string;
  createdAt: string;
};
const names: Record<string, string> = {
  assignment: "派单",
  order: "订单",
  timer: "服务计时",
  coupon: "优惠券",
  refund: "退款",
  note: "订单留言",
  ticket: "客服工单",
  notice: "平台公告"
};
export default function Inbox() {
  const side = getRole(),
    [events, set] = useState<Item[]>([]),
    [only, filter] = useState(false),
    [unread, count] = useState(0),
    [more, show] = useState(false),
    [error, fail] = useState(false),
    [ready, done] = useState(false);
  const seq = useRef(0);
  async function load(skip = 0, mode = only) {
    const n = ++seq.current;
    try {
      const data = await club<{ events: Item[]; unread: number }>(
        "inbox?side=" + side + "&unread=" + Number(mode) + "&offset=" + skip
      );
      if (n !== seq.current) return;
      set((old) =>
        skip ? [...old, ...data.events.filter((x) => !old.some((o) => o.id === x.id))] : data.events
      );
      count(data.unread);
      show(data.events.length === 30);
      fail(false);
    } catch {
      if (n === seq.current) fail(true);
    } finally {
      if (n === seq.current) done(true);
    }
  }
  useDidShow(() => void load());
  useVisibleRefresh(events.length <= 30, () => load(), 20000);
  async function read(rows: Item[], open = false) {
    try {
      const ids = rows.filter((e) => !e.readAt).map((e) => e.id);
      if (ids.length) {
        await club("read", { side, ids });
        await load();
      }
      if (!open || rows[0]?.category === "exit") return;
      const e = rows[0],
        id = encodeURIComponent(e.target);
      go(
        e.category === "case"
          ? "/pages/worker-hub/index?mode=cases"
          : e.category === "payout"
            ? "/pages/withdraw/index"
            : e.category === "notice"
              ? "/pages/announcements/index?id=" + id
              : e.category === "coupon"
                ? "/pages/club/index"
                : e.category === "ticket"
                  ? "/pages/club/index?mode=tickets&orderId=" + id
                  : "/pages/" +
                    (side === "worker" ? "worker-order-detail" : "order-detail") +
                    "/index?id=" +
                    id
      );
    } catch (e) {
      warn(e);
    }
  }
  return (
    <View className="flow-page">
      <View className="flow-title">
        {side === "worker" ? "打手" : "老板"}消息 · {unread} 条未读
      </View>
      <View className="flow-links">
        <Text
          onClick={() => {
            filter(!only);
            void load(0, !only);
          }}
        >
          {only ? "查看全部" : "只看未读"}
        </Text>
        <Text onClick={() => void read(events.filter((e) => !e.readAt).slice(0, 100))}>
          已加载消息标为已读（最多100条）
        </Text>
      </View>
      {events.map((e) => (
        <View className="flow-card" key={e.id} onClick={() => void read([e], true)}>
          <View className="flow-links" style={{ color: e.readAt ? "#b1abba" : "#73eac2" }}>
            {e.readAt ? "" : "● "}
            {names[e.category] ?? (e.category === "case" ? "审核" : "财务")}
            <Text>{new Date(e.createdAt).toLocaleString()}</Text>
          </View>
          <View>{e.title} ›</View>
        </View>
      ))}
      {error ? (
        <View className="flow-action" onClick={() => void load()}>
          加载失败，重试
        </View>
      ) : !ready ? (
        <View className="flow-skeleton" />
      ) : !events.length ? (
        <View className="flow-copy">暂无{only ? "未读" : ""}消息</View>
      ) : more ? (
        <View className="flow-action" onClick={() => void load(events.length)}>
          加载更多
        </View>
      ) : null}
    </View>
  );
}
