import { View, Input, Text } from "@tarojs/components";
import { useState, useEffect, useRef } from "react";
import { useVisibleRefresh } from "../hooks/useVisibleRefresh";
import { club, go, warn } from "../services/club";
import type { MiniOrder } from "../services/orders";
type Note = { mine: boolean; body: string; time: string };
export function ServiceRoom({ order, worker = false }: { order: MiniOrder; worker?: boolean }) {
  const [notes, set] = useState<Note[]>([]),
    [draft, write] = useState(""),
    [partner, show] = useState(""),
    [returned, back] = useState(""),
    [expanded, open] = useState(false),
    [error, fail] = useState(false);
  const lock = useRef(false),
    seq = useRef(0);
  const id = encodeURIComponent(order.id);
  const assigned = !!order.assignedWorkerId;
  const active =
    assigned &&
    ["pendingTake", "serving", "pendingDone"].includes(order.status) &&
    order.refundStatus !== "pending";
  async function refresh() {
    const n = ++seq.current;
    try {
      const list = await club<Note[]>("notes?id=" + id);
      if (n === seq.current) {
        set(list);
        fail(false);
      }
    } catch {
      if (n === seq.current) fail(true);
    }
  }
  useEffect(() => {
    let ok = true;
    if (assigned) {
      void refresh();
      if (!worker)
        void club<string>("partner?id=" + id)
          .then((x) => {
            if (ok) show(x);
          })
          .catch(() => undefined);
    }
    if (!worker && order.refundStatus === "approved" && order.discountFen)
      void club<string>("returned?id=" + id)
        .then((x) => {
          if (ok) back(x);
        })
        .catch(() => undefined);
    return () => {
      ok = false;
      seq.current++;
    };
  }, [id, assigned, worker, order.refundStatus, order.discountFen]);
  useVisibleRefresh(active, refresh, expanded ? 6000 : 18000);
  async function send() {
    if (!draft.trim() || lock.current) return;
    lock.current = true;
    try {
      const rows = await club<Note[]>("notes", { id: order.id, text: draft.trim() });
      seq.current++;
      set(rows);
      write("");
      fail(false);
    } catch (e) {
      warn(e);
    } finally {
      lock.current = false;
    }
  }
  return (
    <View className="flow-card">
      <View className="flow-title">服务进度</View>
      {order.appointment && (
        <View>预约意向 · {new Date(order.appointment).toLocaleString()}，请双方确认</View>
      )}
      {[
        [order.paidTime, "支付成功"],
        [order.assignedAt, "指派 " + order.workerName],
        [order.startedAt, "开始服务"],
        [order.submittedAt, "提交验收"],
        [order.completedAt, "完成"]
      ].map(([time, label]) =>
        time ? (
          <View className="flow-copy" key={label}>
            ✓ {label} {time.includes("T") ? new Date(time).toLocaleString() : time}
          </View>
        ) : null
      )}
      {!order.timer && order.status === "serving" && order.startedAt && (
        <View>
          已服务约 {Math.max(0, Math.floor((Date.now() - Date.parse(order.startedAt)) / 60000))}{" "}
          分钟
        </View>
      )}
      {partner && (
        <View
          className="flow-links"
          onClick={() => go("/pages/workers/index?id=" + encodeURIComponent(partner))}
        >
          {order.workerName} · 查看主页 ›
        </View>
      )}
      {returned && <View>优惠券 · {returned}</View>}
      {assigned && (
        <>
          <View className="flow-links" onClick={() => open(!expanded)}>
            订单留言 · {notes.length}
            <Text>{expanded ? "收起" : "展开 ›"}</Text>
          </View>
          {error && <Text onClick={() => void refresh()}>留言加载失败，重试</Text>}
          {notes.slice(expanded ? 0 : -1).map((m, i) => (
            <View className="flow-copy" key={i}>
              {m.mine ? "我" : worker ? "老板" : "打手"} · {new Date(m.time).toLocaleTimeString()}
              {m.body}
            </View>
          ))}
          {expanded && active && (
            <>
              <Input
                className="flow-field"
                maxlength={500}
                placeholder="约定时间或进度，请勿发送密码"
                value={draft}
                onInput={(e) => write(e.detail.value)}
              />
              <View className="flow-action" onClick={() => void send()}>
                发送留言
              </View>
            </>
          )}
        </>
      )}
    </View>
  );
}
