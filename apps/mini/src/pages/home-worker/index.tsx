import { club, go } from "../../services/club";
import { InboxBadge } from "../../components/InboxBadge";
import { useVisibleRefresh } from "../../hooks/useVisibleRefresh";
import { useWorkerRefresh } from "../../hooks/useWorkerRefresh";
import { orderTitle } from "../../utils/catalog-label";
import { View, Text, ScrollView } from "@tarojs/components";
import Taro from "@tarojs/taro";
import { useCallback, useState } from "react";
import "./index.scss";
import { BottomBar } from "../../components/bottom-bar/BottomBar";
import { ContactSupportFab } from "../../components/contact-support/ContactSupportFab";
import { getRole } from "../../utils/role";
import { navigateToPage } from "../../utils/tab-nav";
import type { MiniOrder } from "../../services/orders";
import {
  fetchWorkerWorkbench,
  patchWorkerPresence,
  type WorkerPresenceMode,
  type WorkerWorkbenchSummary
} from "../../services/worker-workbench";

type PendingCardModel = {
  id: string;
  title: string;
  difficulty: string;
  requirement: string;
  remainTimeText: string;
  amountText: string;
};

/** 待接单卡片映射 */
const mapPendingCard = (order: MiniOrder): PendingCardModel => ({
  id: order.id,
  title: (order.nudgedAt ? "[已催单] " : "") + orderTitle(order),
  difficulty: order.packageTag || "常规",
  requirement: order.appointment
    ? "预约 " + new Date(order.appointment).toLocaleString()
    : (order.deliveries[0]?.text ?? order.serviceTitle),
  remainTimeText:
    (order.waitSeconds ?? 0) >= (order.remind ?? 1) * 60
      ? "已等待 " + Math.floor((order.waitSeconds ?? 0) / 60) + " 分钟，请尽快处理"
      : `下单 ${order.createdAt}`,
  amountText: order.earnings
    ? "预计所得 ¥" + ((order.earnings.gross - order.earnings.fee) / 100).toFixed(2)
    : "核对收益"
});

/** 收益较昨日文案 */
const formatTrendText = (pct: number | null): string => {
  if (pct === null || Number.isNaN(pct)) return "— 较昨日";
  const sign = pct >= 0 ? "+" : "";
  return `${sign}${pct}% 较昨日`;
};

const WorkerHomePage = ({ hideBar = false }: { hideBar?: boolean }) => {
  const role = getRole();
  const [focus, setFocus] = useState<{
    amount: number;
    blocked: boolean;
    work: {
      id: string;
      serviceTitle: string;
      appointment?: string;
      status: string;
      startedAt?: string;
      refundStatus: string;
    }[];
  }>();
  const [presence, setPresence] = useState<WorkerPresenceMode>("rest");
  const [summary, setSummary] = useState<WorkerWorkbenchSummary | null>(null);
  const [pendingOrders, setPendingOrders] = useState<MiniOrder[]>([]);
  const [loading, setLoading] = useState(true);

  const loadWorkbench = useCallback(async (silent = false) => {
    try {
      if (!silent) setLoading(true);
      const data = await fetchWorkerWorkbench();
      void club<NonNullable<typeof focus>>("worker-focus")
        .then(setFocus)
        .catch(() => setFocus(undefined));
      setPresence(data.presence);
      setSummary(data.summary);
      setPendingOrders(data.pendingOrders ?? []);
    } catch (error: unknown) {
      if (silent) return false;
      void Taro.showToast({
        title: error instanceof Error ? error.message : "加载工作台失败",
        icon: "none"
      });
      return false;
    } finally {
      setLoading(false);
    }
  }, []);

  useWorkerRefresh(loadWorkbench);
  useVisibleRefresh(role === "worker" && !loading, () => loadWorkbench(true), 15000);

  const handleStatusActionClick = async (mode: WorkerPresenceMode) => {
    try {
      const res = await patchWorkerPresence(mode);
      setPresence(res.mode);
      void Taro.showToast({
        title:
          res.mode === "away" ? "已暂离" : res.mode === "online" ? "已切换为在线" : "已切换为休整",
        icon: "none"
      });
    } catch (error: unknown) {
      void Taro.showToast({
        title: error instanceof Error ? error.message : "状态更新失败",
        icon: "none"
      });
    }
  };

  const handleGoAllOrders = () => {
    void Taro.switchTab({ url: "/pages/orders/index" });
  };

  const handleStartOrder = async (orderId: string) => {
    try {
      // 先核对履约要求，再确认接单。
      void navigateToPage(`/pages/worker-order-detail/index?id=${encodeURIComponent(orderId)}`);
    } catch (error: unknown) {
      void Taro.showToast({
        title: error instanceof Error ? error.message : "开始执行失败",
        icon: "none"
      });
    }
  };

  const incomeMain = summary != null ? summary.todayIncome.toFixed(2) : "—";

  const trendText = summary != null ? formatTrendText(summary.incomeTrendPercent) : "—";

  return (
    <View className={`workerCommand ${hideBar ? "workerCommand--nativeTab" : ""}`}>
      <View className="workerCommand__topBar">
        <View className="workerCommand__brandWrap">
          <Text className="workerCommand__brandIcon">⌘</Text>
          <Text className="workerCommand__brandText">欢迎回来，准备好下一次任务了吗？</Text>
        </View>
        <View
          className={`workerCommand__onlineBadge ${presence === "online" ? "" : "workerCommand__onlineBadge--rest"}`}
        >
          <View className="workerCommand__onlineDot" />
          <Text className="workerCommand__onlineText">
            {presence === "away" ? "暂离" : presence === "online" ? "在线" : "休整"}
          </Text>
        </View>
      </View>

      <ScrollView scrollY enhanced showScrollbar={false} className="workerCommand__scroll">
        <View className="flow-card">
          <View className="flow-links">
            <Text onClick={() => go("/pages/worker-hub/index")}>打手中心 ›</Text>
            <Text onClick={() => go("/pages/worker-hub/index?mode=push")}>消息订阅 ›</Text>
            <Text onClick={() => go("/pages/withdraw/index")}>
              {focus
                ? focus.blocked
                  ? "提现暂停"
                  : "可提 ¥" + (focus.amount / 100).toFixed(2)
                : "核对余额"}{" "}
              ›
            </Text>
          </View>
          {focus && (
            <View className="flow-copy">
              待接 {pendingOrders.length} · 服务中{" "}
              {focus.work.filter((x) => x.startedAt && x.status === "serving").length} · 待验收{" "}
              {focus.work.filter((x) => x.status === "pendingDone").length} · 预约{" "}
              {focus.work.filter((x) => x.appointment && !x.startedAt).length}
            </View>
          )}
          {focus?.work
            .filter((x) => x.status !== "pendingTake" || x.appointment)
            .slice(0, 4)
            .map((x) => (
              <View className="flow-links" key={x.id} onClick={() => void handleStartOrder(x.id)}>
                <Text>{x.serviceTitle}</Text>
                <Text>
                  {x.refundStatus === "pending"
                    ? "退款中"
                    : x.status === "pendingDone"
                      ? "待验收"
                      : x.startedAt
                        ? "服务中"
                        : x.appointment
                          ? new Date(x.appointment).toLocaleString()
                          : "待开始"}{" "}
                  ›
                </Text>
              </View>
            ))}
        </View>
        <View className="workerCommand__content">
          <View className="workerCommand__heroHeader workerCommand__statsCard">
            <View>
              <Text className="workerCommand__heroTitle">调整状态</Text>
            </View>
            <InboxBadge worker />
            <View className="workerCommand__statusActions">
              <View
                className="workerCommand__statusBtn"
                onClick={() => void handleStatusActionClick("away")}
              >
                暂离
              </View>
              <View
                className={`workerCommand__statusBtn ${presence === "rest" ? "workerCommand__statusBtn--online" : ""}`}
                onClick={() => void handleStatusActionClick("rest")}
                aria-label="切换状态为休整"
              >
                <Text className="workerCommand__statusBtnText">休整</Text>
              </View>
              <View
                className={`workerCommand__statusBtn ${presence === "online" ? "workerCommand__statusBtn--online" : ""}`}
                onClick={() => void handleStatusActionClick("online")}
                aria-label="切换状态为在线"
              >
                <Text className="workerCommand__statusBtnText">在线</Text>
              </View>
            </View>
          </View>

          {loading ? (
            <View className="workerCommand__loadingHint">
              <Text className="workerCommand__loadingHintText">加载中…</Text>
            </View>
          ) : null}

          <View className="workerCommand__statsGrid">
            <View className="workerCommand__statsCard workerCommand__statsCard--income">
              <Text className="workerCommand__statsLabel">今日收益</Text>
              <View className="workerCommand__incomeRow">
                <Text className="workerCommand__incomeCurrency">¥</Text>
                <Text className="workerCommand__incomeValue">{incomeMain}</Text>
              </View>
              <Text className="workerCommand__statsTrend">{trendText}</Text>
            </View>

            <View className="workerCommand__statsCard workerCommand__statsCardFinish">
              <Text className="workerCommand__statsLabel">今日完成单</Text>
              <Text className="workerCommand__statsValue">
                {summary != null ? String(summary.completedOrdersToday) : "—"}
              </Text>
            </View>

            <View className="workerCommand__statsCard">
              <View className="workerCommand__statsCardFinish">
                <Text className="workerCommand__statsLabel">成功率</Text>
                <Text className="workerCommand__statsValue">
                  {summary != null ? `${summary.successRatePercent}%` : "—"}
                </Text>
              </View>
              <View className="workerCommand__progressTrack">
                <View
                  className="workerCommand__progressFill"
                  style={{
                    width: `${summary != null ? Math.min(100, Math.max(0, summary.successRatePercent)) : 0}%`
                  }}
                />
              </View>
            </View>
          </View>

          <View className="workerCommand__sectionHeader">
            <View className="workerCommand__sectionLeft">
              <Text className="workerCommand__sectionTitle">待确认派单</Text>
              <Text className="workerCommand__sectionCount">
                {!loading ? `${pendingOrders.length} 单` : "…"}
              </Text>
            </View>
            <View
              className="workerCommand__sectionLink"
              onClick={handleGoAllOrders}
              aria-label="查看全部订单"
            >
              <Text className="workerCommand__sectionLinkText">全部订单</Text>
              <Text className="workerCommand__sectionLinkArrow">›</Text>
            </View>
          </View>

          <View className="workerCommand__orderList">
            {!loading &&
              pendingOrders.map((order) => {
                const card = mapPendingCard(order);
                return (
                  <View key={card.id} className="workerCommand__orderCard">
                    <View className="workerCommand__orderMain">
                      <View className="workerCommand__orderTitleRow">
                        <Text className="workerCommand__orderTitle">{card.title}</Text>
                        <Text className="workerCommand__orderDifficulty">{card.difficulty}</Text>
                      </View>
                      <Text className="workerCommand__orderDesc">{card.requirement}</Text>
                      <View className="workerCommand__orderMeta">
                        <Text className="workerCommand__orderMetaItem">
                          ⏱ {card.remainTimeText}
                        </Text>
                        <Text className="workerCommand__orderMetaItem workerCommand__orderMetaItem--amount">
                          {card.amountText}
                        </Text>
                      </View>
                    </View>
                    <View
                      className="workerCommand__orderAction"
                      onClick={() => void handleStartOrder(card.id)}
                      aria-label={`执行${card.title}`}
                    >
                      <Text className="workerCommand__orderActionText">查看派单</Text>
                    </View>
                  </View>
                );
              })}
          </View>

          {!loading && pendingOrders.length === 0 ? (
            <View className="workerCommand__emptyPool">
              <Text className="workerCommand__emptyPoolText">暂无指派给你的订单</Text>
            </View>
          ) : null}
        </View>
      </ScrollView>

      {hideBar ? null : <BottomBar role={role} activeKey="home" />}
      <ContactSupportFab from="home-worker" role={role} />
    </View>
  );
};

export default WorkerHomePage;
