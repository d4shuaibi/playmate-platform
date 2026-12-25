import { View, Input, Text } from "@tarojs/components";
import Taro from "@tarojs/taro";
import { useState, useEffect, useRef } from "react";
import { club, warn } from "../services/club";
import type { MiniOrder } from "../services/orders";
function duration(ms: number) {
  const seconds = Math.floor(Math.abs(ms) / 1000);
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map((x) => String(x).padStart(2, "0"))
    .join(":");
}
export function ServiceTimer({
  order,
  worker = false,
  refresh
}: {
  order: MiniOrder;
  worker?: boolean;
  refresh: () => Promise<unknown>;
}) {
  const t = order.timer,
    [elapsed, set] = useState(t?.elapsed ?? 0),
    [reason, write] = useState(""),
    lock = useRef(false),
    alerts = useRef(new Set<string>());
  useEffect(() => {
    if (!t) return;
    const start = Date.now();
    function tick() {
      if (!t) return;
      const current = t.elapsed + (t.running ? Math.max(0, Date.now() - start) : 0);
      set(current);
      const remaining = t.duration * 60000 - current;
      if (t.running && t.duration && remaining <= 300000) {
        const msg =
          remaining <= 0 ? "约定时间已到，不自动扣费" : t.duration > 5 ? "服务剩余不到5分钟" : "";
        if (msg && !alerts.current.has(msg)) {
          alerts.current.add(msg);
          void Taro.showToast({ title: msg, icon: "none" });
        }
      }
    }
    tick();
    if (t.running) {
      const timer = setInterval(tick, 1000);
      return () => clearInterval(timer);
    }
  }, [t]);
  async function act(action: string) {
    if (lock.current) return;
    lock.current = true;
    try {
      await club("timer", { action, reason, id: order.id, revision: order.revision });
      write("");
    } catch (e) {
      warn(e);
    } finally {
      await refresh().catch(() => undefined);
      lock.current = false;
    }
  }
  if (!t || !order.startedAt) return null;
  const left = t.duration * 60000 - elapsed;
  return (
    <View style={{ padding: "14px", borderRadius: "14px", background: "#171820" }}>
      <View
        className="flow-title"
        style={{ color: left < 0 && t.duration ? "#ffbe83" : "#bdeedc" }}
      >
        {order.status !== "serving" || !t.duration
          ? "有效服务 " + duration(elapsed)
          : (t.paused ? "暂停 · " : "") + (left <= 0 ? "已超时 " : "剩余 ") + duration(left)}
      </View>
      {t.duration > 0 && (
        <>
          <View className="flow-copy">
            约定 {t.duration} 分钟 · 累计暂停 {duration(t.pause)} · 到时仅提醒
          </View>
          {order.status === "serving" && order.startedAt && order.refundStatus !== "pending" && (
            <>
              {t.reason && (
                <View className="flow-copy">
                  {t.paused ? "暂停原因" : "申请暂停，确认前仍计时"} · {t.reason}
                </View>
              )}
              {t.paused ? (
                <View className="flow-action" onClick={() => void act("resume")}>
                  恢复计时
                </View>
              ) : t.request ? (
                <View className="flow-links">
                  {t.request !== (worker ? "worker" : "user") && (
                    <Text onClick={() => void act("confirm")}>确认暂停</Text>
                  )}
                  <Text onClick={() => void act("cancel")}>
                    {t.request === (worker ? "worker" : "user") ? "撤回申请" : "拒绝暂停"}
                  </Text>
                </View>
              ) : (
                <>
                  <Input
                    className="flow-field"
                    value={reason}
                    maxlength={200}
                    placeholder="暂停原因（对方确认后生效）"
                    onInput={(e) => write(e.detail.value)}
                  />
                  <Text
                    onClick={() =>
                      reason.trim() ? void act("request") : warn(Error("请填写暂停原因"))
                    }
                  >
                    申请暂停 ›
                  </Text>
                </>
              )}
            </>
          )}
        </>
      )}
    </View>
  );
}
