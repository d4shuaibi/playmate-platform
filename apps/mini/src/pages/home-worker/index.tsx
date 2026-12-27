import { View, Text, ScrollView } from "@tarojs/components";
import Taro from "@tarojs/taro";
import { useCallback, useRef, useState } from "react";
import { useVisibleRefresh } from "../../hooks/useVisibleRefresh";
import { useWorkerRefresh } from "../../hooks/useWorkerRefresh";
import { InboxBadge } from "../../components/InboxBadge";
import { BottomBar } from "../../components/bottom-bar/BottomBar";
import { ContactSupportFab } from "../../components/contact-support/ContactSupportFab";
import { getRole } from "../../utils/role";
import { club, go, warn } from "../../services/club";
import {
  fetchWorkerWorkbench,
  patchWorkerPresence,
  type WorkerWorkbenchData,
  type WorkerPresenceMode
} from "../../services/worker-workbench";
import { type Focus, money, subscribe } from "../../services/shift";
import "./index.scss";
const times = (n: number) =>
  new Date(n).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
const hub = (mode: string) => go("/pages/worker-hub/index?mode=" + mode);
const detail = (id: string) => go("/pages/worker-order-detail/index?id=" + encodeURIComponent(id));
export default function WorkerHomePage({ hideBar = false }: { hideBar?: boolean }) {
  const [data, set] = useState<WorkerWorkbenchData>(),
    [f, focus] = useState<Focus>(),
    [err, fail] = useState(false),
    [filter, tab] = useState("all");
  const last = useRef<Set<string> | undefined>(undefined),
    version = useRef(0),
    role = getRole();
  const load = useCallback(async (silent = false) => {
    if (getRole() !== "worker") return false;
    const seq = ++version.current;
    try {
      const [a, b] = await Promise.all([fetchWorkerWorkbench(), club<Focus>("worker-focus")]);
      if (seq !== version.current) return false;
      if (
        process.env.TARO_ENV !== "h5" &&
        last.current &&
        a.pendingOrders.some((o) => !last.current?.has(o.id))
      )
        void Taro.vibrateShort({ type: "medium" }).catch(() => undefined);
      last.current = new Set(a.pendingOrders.map((o) => o.id));
      set(a);
      focus(b);
      fail(false);
      return true;
    } catch (e) {
      fail(true);
      if (!silent) warn(e);
      return false;
    }
  }, []);
  useWorkerRefresh(load);
  useVisibleRefresh(role === "worker", () => load(true), 15000);
  async function online(mode: WorkerPresenceMode) {
    try {
      if (mode === "online" && (f?.shift?.leave || f?.shift?.finish)) {
        hub("shift");
        return;
      }
      if (process.env.TARO_ENV !== "h5" && mode === "online" && f?.template && !f.authorized)
        void subscribe(f.template)
          .then(() => load(true))
          .catch(warn);
      await patchWorkerPresence(mode);
      await load(true);
    } catch (e) {
      warn(e);
    }
  }
  const day = f?.trend[29],
    jobs = f?.work || [],
    pool = data?.pendingOrders || [],
    serving = jobs.filter((x) => x.status === "serving"),
    done = jobs.filter((x) => x.status === "pendingDone"),
    bookings = jobs.filter((x) => x.appointment && !x.startedAt).sort((a, b) => a.start - b.start);
  const counts: [string, string, number][] = [
    ["pool", "待接单", pool.length],
    ["live", "待开工 / 服务", serving.length],
    ["done", "待验收", done.length],
    ["book", "预约", bookings.length]
  ];
  const current =
    filter === "done"
      ? done
      : filter === "live"
        ? serving
        : filter === "all"
          ? serving.filter((x) => !x.appointment || x.startedAt)
          : [];
  return (
    <View className="desk">
      <ScrollView scrollY className="deskScroll">
        <View className="deskPad">
          <View className="dbRow">
            <View>
              <View className="dbTitle">
                {f ? f.name + " · " + (f.grade === "top" ? "顶级 15%" : "普通 20%") : "接单工作台"}
              </View>
              <Text className="dbSub">
                {f?.available
                  ? "在线 · 可接单"
                  : data?.presence === "online"
                    ? "在线 · 检查排班或商品权限"
                    : "当前未开放自主选单"}
              </Text>
            </View>
            <InboxBadge worker />
          </View>
          <View className="dbRow dbModes">
            {(
              [
                ["online", "在线"],
                ["away", "暂离"],
                ["rest", "休整"]
              ] as const
            ).map(([key, label]) => (
              <Text
                key={key}
                className={data?.presence === key ? "picked" : ""}
                onClick={() => void online(key)}
              >
                {label}
              </Text>
            ))}
            <Text onClick={() => hub("shift")}>排班 ›</Text>
          </View>
          {err && (
            <View className="dbWarn" onClick={() => void load()}>
              数据刷新失败 · 点击重试
            </View>
          )}
          <View className="dbMoney">
            <View className="dbRow">
              <Text>今日所得 · 抽成后</Text>
              <Text onClick={() => hub("salary")}>月度账单 ›</Text>
            </View>
            <View className="dbBig">{day ? money(day.income) : "—"}</View>
            <View className="dbSub">
              完成 {day?.count || 0} 单 · 服务 {Math.round(day?.minutes || 0)} 分钟 ·
              {day?.minutes ? "平均 " + money((day.income * 60) / day.minutes) + "/时" : "暂无时薪"}
            </View>
            {f && (
              <View className="dbSub">
                本月所得 {money(f.monthIncome)}
                {f.payout ? " · " + f.payout.day + " 排期 " + money(f.payout.amount) : ""}
              </View>
            )}
            <View className="dbCash dbRow">
              <View>可提现 · {f ? (f.blocked ? "暂停" : money(f.amount)) : "—"}</View>
              <Text className="dbButton" onClick={() => go("/pages/withdraw/index")}>
                {f?.blocked ? "查看明细" : "申请提现"}
              </Text>
            </View>
          </View>
          <View className="dbRow dbCounts">
            {counts.map(([key, name, n]) => (
              <View
                key={key}
                className={filter === key ? "picked" : ""}
                onClick={() => tab(filter === key ? "all" : key)}
              >
                <View className="dbNum">{n}</View>
                {name}
              </View>
            ))}
          </View>
          <View
            className="dbRow dbNotify"
            onClick={() => {
              if (process.env.TARO_ENV !== "h5" && f?.template && !f.authorized)
                void subscribe(f.template)
                  .then(() => load(true))
                  .catch(warn);
              else hub("push");
            }}
          >
            <Text>
              {process.env.TARO_ENV === "h5"
                ? "服务号与站内提醒"
                : f?.authorized
                  ? "已订阅下一笔派单"
                  : f?.template
                    ? "开启下一笔微信派单提醒"
                    : "站内消息提醒"}
            </Text>
            <Text>管理 ›</Text>
          </View>
          {(filter === "pool" || filter === "all") &&
            pool.map((o) => (
              <View className="dbCard new" key={o.id} onClick={() => detail(o.id)}>
                <View className="dbRow">
                  <Text className="dbAccent">
                    新派单 · 等待 {Math.floor((o.waitSeconds || 0) / 60)} 分钟
                  </Text>
                  <Text>{o.appointment ? "预约" : "即时"}</Text>
                </View>
                <View className="dbName">{o.serviceTitle}</View>
                <View className="dbSub">
                  {o.gameName} · {o.region} ·{" "}
                  {o.timer?.duration ? o.timer.duration + " 分钟" : "按任务验收"}
                </View>
                {jobs.find((x) => x.id === o.id)?.conflict && (
                  <View className="dbWarn">时段可能重叠，请先核对</View>
                )}
                <View className="dbRow dbBottom">
                  <Text>
                    预计 {o.earnings ? money(o.earnings.gross - o.earnings.fee) : "—"}{" "}
                    {o.earnings && o.timer?.duration
                      ? " · " +
                        money(((o.earnings.gross - o.earnings.fee) * 60) / o.timer.duration) +
                        "/时"
                      : ""}
                  </Text>
                  <Text className="dbButton">查看并接单</Text>
                </View>
              </View>
            ))}
          {(filter === "all" || current.length > 0) && (
            <View className="dbRow dbHead">
              <Text>{filter === "done" ? "等待验收" : "当前服务"}</Text>
              <Text
                className="dbSub"
                onClick={() => void Taro.switchTab({ url: "/pages/orders/index" })}
              >
                全部订单 ›
              </Text>
            </View>
          )}
          {current.map((x) => (
            <View className="dbCard" key={x.id} onClick={() => detail(x.id)}>
              <View className="dbRow">
                <Text>{x.serviceTitle}</Text>
                <Text className="dbAccent">
                  {x.refundStatus === "pending"
                    ? "退款处理中"
                    : x.status === "pendingDone"
                      ? "待验收"
                      : !x.startedAt
                        ? x.startRequestedAt
                          ? "等待确认"
                          : "待开工"
                        : x.end
                          ? "预计 " + times(x.end) + " 结束"
                          : "服务中"}
                </Text>
              </View>
              <View className="dbBottom dbRow">
                <Text className="dbSub">所得预估 {money(x.share * 100)}</Text>
                <Text>{x.startedAt ? "沟通与交付" : "查看订单"} ›</Text>
              </View>
            </View>
          ))}
          {filter === "all" && !!done.length && (
            <View className="dbNotify dbRow" onClick={() => tab("done")}>
              待验收 {done.length} 单 · 预计 {money(done.reduce((n, x) => n + x.share * 100, 0))} ›
            </View>
          )}
          {(filter === "all" || filter === "book") && !!bookings.length && (
            <View className="dbCard">
              <View className="dbHead">预约时间轴</View>
              {bookings.map((x) => (
                <View key={x.id} className="dbSlot" onClick={() => detail(x.id)}>
                  <View className="dbSub">
                    {new Date(x.start).toLocaleDateString()} · {times(x.start)}{" "}
                    {x.end ? "– " + times(x.end) : " · 任务单"}
                  </View>
                  {x.serviceTitle} {x.conflict && <Text className="dbWarn">可能冲突</Text>}
                </View>
              ))}
            </View>
          )}
          {(filter === "all"
            ? !current.length && !pool.length
            : !counts.find((x) => x[0] === filter)?.[2]) && (
            <View className="dbSub dbEmpty">{data ? "暂无该类任务" : "正在同步工作台…"}</View>
          )}
          <View className="dbTools">
            {[
              ["insights", "收入趋势"],
              ["quality", "我的评价"],
              ["promotion", "晋级进度"],
              ["cases", "申诉记录"],
              ["shift", "接单资格"],
              ["learn", "公告培训"],
              ["feedback", "意见反馈"],
              ["profile", "打手资料"]
            ].map(([k, v]) => (
              <Text key={k} onClick={() => hub(k)}>
                {v}
              </Text>
            ))}
          </View>
        </View>
      </ScrollView>
      {!hideBar && <BottomBar role={role} activeKey="home" />}
      <ContactSupportFab from="home-worker" role={role} />
    </View>
  );
}
