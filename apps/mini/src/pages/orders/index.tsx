import { useVisibleRefresh } from "../../hooks/useVisibleRefresh";
import { orderTitle } from "../../utils/catalog-label";
import { ListSkeleton, useBatch } from "../../components/ListFeedback";
import { View, Text, Input, Image, type ITouchEvent } from "@tarojs/components";
import Taro, { useDidShow } from "@tarojs/taro";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import "./index.scss";
import { ContactSupportFab } from "../../components/contact-support/ContactSupportFab";
import { consumeOrdersTabIntent, navigateToPage, peekOrdersTabIntent } from "../../utils/tab-nav";
import { useTabBarSync } from "../../hooks/useTabBarSync";
import { LoginModal } from "../../components/login-modal/LoginModal";
import { fetchRefunds, waitForOrderReads } from "../../services/refund-inbox";
import WorkerOrdersPage from "../worker-orders/index";
import { getToken } from "../../utils/session";
import {
  fetchMiniOrders,
  peekDefaultMiniOrders,
  type MiniOrder,
  type MiniOrderStatus,
  type MiniOrderTabCounts
} from "../../services/orders";
import { miniImageSrc } from "../../services/mini-me";

type OrderStatusKey =
  | "all"
  | "pendingPay"
  | "pendingTake"
  | "serving"
  | "pendingDone"
  | "refundAfterSale"
  | "cancelled";

type OrderTab = {
  key: OrderStatusKey;
  label: string;
};

type OrderAccent = "primary" | "secondary" | "error" | "neutral";

type OrderCard = {
  unread: boolean;
  id: string;
  orderNo: string;
  statusKey: MiniOrderStatus;
  statusLabel: string;
  title: string;
  createdAtText: string;
  amountText: string;
  planText: string;
  accent: OrderAccent;
  actionLabel: string;
  coverImage: string;
};

const TAB_DEFS: OrderTab[] = [
  { key: "all", label: "全部" },
  { key: "refundAfterSale", label: "退款/售后" },
  { key: "pendingPay", label: "待付款" },
  { key: "pendingTake", label: "待接单" },
  { key: "serving", label: "服务中" },
  { key: "pendingDone", label: "待结单" },
  { key: "cancelled", label: "已取消" }
];

const STATUS_LABEL: Record<MiniOrderStatus, string> = {
  pendingPay: "待付款",
  pendingTake: "待接单",
  serving: "服务中",
  pendingDone: "待结单",
  done: "已完成",
  cancelled: "已取消"
};

const EMPTY_COUNTS: MiniOrderTabCounts = {
  all: 0,
  pendingPay: 0,
  pendingTake: 0,
  serving: 0,
  pendingDone: 0,
  cancelled: 0,
  refundAfterSale: 0
};

/** 列表卡片左侧强调色 */
const resolveAccent = (status: MiniOrderStatus): OrderAccent => {
  if (status === "pendingPay") return "primary";
  if (status === "pendingTake") return "neutral";
  if (status === "serving" || status === "pendingDone") return "secondary";
  if (status === "cancelled") return "error";
  return "neutral";
};

/** 金额展示（元） */
const formatMoney = (amount: number): string => {
  const text = amount.toLocaleString("zh-CN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
  return `¥ ${text}`;
};

/** 将接口订单映射为卡片展示模型 */
const mapOrderToCard = (order: MiniOrder): OrderCard => {
  const statusKey = order.status;
  const actionLabel =
    statusKey === "pendingPay"
      ? "去支付"
      : statusKey === "done" && !order.rating
        ? "查看与评价"
        : "查看详情";
  // 退款申请处理中/已退款时，状态文案优先展示退款进度
  const refundLabel =
    order.refundStatus === "pending"
      ? order.refundProcessing
        ? "退款处理中"
        : "退款待处理"
      : order.refundStatus === "approved"
        ? "已退款"
        : null;
  return {
    unread: order.unread === true,
    id: order.id,
    orderNo: order.orderNo,
    statusKey,
    statusLabel:
      refundLabel ??
      (order.needsChoice && statusKey === "pendingTake"
        ? "待重新选择"
        : order.disputeReason && !order.disputeResult && statusKey === "pendingDone"
          ? "异议处理中"
          : statusKey === "pendingTake" && !order.assignedWorkerId
            ? "待分配"
            : statusKey === "serving" && !order.startedAt
              ? "待开始"
              : STATUS_LABEL[statusKey]),
    title: orderTitle(order),
    createdAtText: `下单时间：${order.createdAt}`,
    amountText: formatMoney(order.amount),
    planText: order.packageTag,
    accent: refundLabel ? "error" : resolveAccent(statusKey),
    actionLabel,
    coverImage: order.coverImage ? miniImageSrc(order.coverImage) : ""
  };
};

/** Tab 文案带上数量 */
const formatTabLabel = (tab: OrderTab, counts: MiniOrderTabCounts): string => {
  if (tab.key === "all") return `${tab.label} (${counts.all})`;
  const n = counts[tab.key];
  return `${tab.label} (${n})`;
};

// 横滑只更新这一行，避免每个触摸事件重新生成订单卡片。
function OrderTabs({
  entry,
  activeTab,
  counts,
  onSelect
}: {
  entry: { tab: OrderStatusKey };
  activeTab: OrderStatusKey;
  counts: MiniOrderTabCounts;
  onSelect: (key: OrderStatusKey) => void;
}) {
  // 微信刷新订单时可能重建滚动节点。把横向偏移保存在页面中，让重绘后的位置保持一致。
  const [offset, setOffset] = useState(0);
  const limit = useRef(0);
  const drag = useRef({ x: 0, left: 0, moved: false });
  const target = useRef<OrderStatusKey | undefined>(activeTab);
  const measureTabs = useCallback(() => {
    // H5 使用浏览器原生滚动。仅在带状态进入时定位，刷新订单数量不打断用户拖动。
    if (process.env.TARO_ENV === "h5") {
      if (!target.current) return;
      Taro.nextTick(() => {
        if (!target.current) return;
        const tab = document.getElementById("order-tab-" + target.current);
        const bar = tab?.closest<HTMLElement>(".ordersPage__tabs");
        if (!tab || !bar || !bar.clientWidth) return;
        const item = tab.getBoundingClientRect();
        bar.scrollLeft +=
          item.left - bar.getBoundingClientRect().left - (bar.clientWidth - item.width) / 2;
        target.current = undefined;
      });
      return;
    }
    Taro.nextTick(() => {
      const query = Taro.createSelectorQuery();
      query.select(".ordersPage__tabs").boundingClientRect();
      query.selectAll(".ordersPage__tab").boundingClientRect();
      query.exec(
        ([box, items]: [
          { width: number },
          Array<{ width: number; left: number; right: number }>
        ]) => {
          if (!box || !items?.length) return;
          const first = items[0].left;
          limit.current = Math.max(0, items[items.length - 1].right - first - box.width);
          const selected = items[TAB_DEFS.findIndex((t) => t.key === target.current)];
          target.current = undefined;
          if (selected)
            setOffset(
              Math.min(
                limit.current,
                Math.max(0, selected.left - first - (box.width - selected.width) / 2)
              )
            );
        }
      );
    });
  }, []);
  useEffect(() => {
    target.current = entry.tab;
    measureTabs();
  }, [entry, measureTabs]);
  useEffect(() => {
    measureTabs();
  }, [counts, measureTabs]);

  return (
    <View
      className="ordersPage__tabs"
      onTouchStart={(e) => {
        if (process.env.TARO_ENV === "h5") return;
        drag.current = { x: (e as ITouchEvent).touches[0].clientX, left: offset, moved: false };
      }}
      onTouchMove={(e) => {
        if (process.env.TARO_ENV === "h5") return;
        const delta = drag.current.x - (e as ITouchEvent).touches[0].clientX;
        if (Math.abs(delta) > 5) drag.current.moved = true;
        if (drag.current.moved)
          setOffset(Math.max(0, Math.min(limit.current, drag.current.left + delta)));
      }}
    >
      <View
        className="ordersPage__tabsInner"
        style={{ position: "relative", left: -offset + "px" }}
      >
        {TAB_DEFS.map((tab) => {
          const isActive = tab.key === activeTab;
          return (
            <View
              key={tab.key}
              id={"order-tab-" + tab.key}
              className={`ordersPage__tab ${isActive ? "ordersPage__tab--active" : ""}`}
              onClick={() => {
                if (!drag.current.moved && tab.key !== activeTab) {
                  onSelect(tab.key);
                }
              }}
              aria-label={`筛选：${tab.label}`}
            >
              <Text
                className={`ordersPage__tabText ${isActive ? "ordersPage__tabText--active" : ""}`}
              >
                {formatTabLabel(tab, counts)}
              </Text>
            </View>
          );
        })}
      </View>
    </View>
  );
}

const OrdersPage = () => {
  const role = useTabBarSync();
  const [activeTab, setActiveTab] = useState<OrderStatusKey>(
    () => TAB_DEFS.find((t) => t.key === Taro.getCurrentInstance().router?.params.tab)?.key ?? "all"
  );
  const [seededOrders] = useState(() =>
    role === "user" && (peekOrdersTabIntent() ?? activeTab) === "all"
      ? peekDefaultMiniOrders()
      : null
  );
  const [hasMore, setHasMore] = useState(() =>
    seededOrders ? seededOrders.items.length < seededOrders.total : false
  );
  const [moreLoading, setMoreLoading] = useState(false);
  const [keyword, setKeyword] = useState("");
  const [orders, setOrders] = useState<MiniOrder[]>(() => seededOrders?.items ?? []);
  const [counts, setCounts] = useState<MiniOrderTabCounts>(
    () => seededOrders?.counts ?? EMPTY_COUNTS
  );
  const [entry, setEntry] = useState(() => ({ tab: activeTab }));
  const [loading, setLoading] = useState(false);
  const [loginOpen, setLoginOpen] = useState(false);
  const ordersRef = useRef<MiniOrder[]>(seededOrders?.items ?? []);
  const [initialToken] = useState(() => getToken());
  const owner = useRef(initialToken);
  const requestId = useRef(0);
  const skipDidShowOnceRef = useRef(true);

  const cards = useMemo(() => orders.map(mapOrderToCard), [orders]);
  const batch = useBatch(JSON.stringify([activeTab, keyword]), cards.length);

  const selectTab = (key: OrderStatusKey) => {
    if (key === activeTab) return;
    requestId.current++;
    setLoading(Boolean(getToken()));
    setMoreLoading(false);
    ordersRef.current = [];
    setOrders([]);
    setHasMore(false);
    setActiveTab(key);
  };
  const loadOrders = useCallback(
    async (append = false) => {
      // 未登录时不调订单接口，直接拉起登录
      const token = getToken();
      const id = ++requestId.current;
      if (owner.current !== token) {
        owner.current = token;
        ordersRef.current = [];
        setOrders([]);
        setCounts(EMPTY_COUNTS);
        setHasMore(false);
        append = false;
      }
      if (!token) {
        setLoading(false);
        setMoreLoading(false);
        setLoginOpen(true);
        return;
      }

      try {
        setMoreLoading(append);
        setLoading(!append && ordersRef.current.length === 0);
        await waitForOrderReads();
        if (id !== requestId.current || token !== getToken()) return;
        const data =
          activeTab === "refundAfterSale"
            ? await fetchRefunds(keyword.trim())
            : await fetchMiniOrders({
                keyword: keyword.trim(),
                status: activeTab === "all" ? undefined : activeTab,
                page: append ? Math.floor(ordersRef.current.length / 50) + 1 : 1,
                pageSize: 50
              });
        if (id !== requestId.current || token !== getToken()) return;
        const merged = append ? [...ordersRef.current, ...data.items] : data.items;
        ordersRef.current = merged;
        setOrders(merged);
        setHasMore(
          "total" in data &&
            typeof data.total === "number" &&
            merged.length < data.total &&
            data.items.length > 0
        );
        setCounts(data.counts);
      } catch (error: unknown) {
        if (id !== requestId.current || token !== getToken()) return;
        void Taro.showToast({
          title: error instanceof Error ? error.message : "加载订单失败",
          icon: "none"
        });
      } finally {
        if (id === requestId.current) {
          setLoading(false);
          setMoreLoading(false);
        }
      }
    },
    [activeTab, keyword]
  );

  useEffect(() => {
    if (role !== "user") return;
    const timer = keyword.trim() ? setTimeout(() => void loadOrders(), 400) : undefined;
    if (timer === undefined) void loadOrders();
    return () => {
      if (timer !== undefined) clearTimeout(timer);
      requestId.current++;
    };
  }, [loadOrders, role]);

  useVisibleRefresh(
    role === "user" &&
      !loading &&
      !moreLoading &&
      orders.length <= 50 &&
      orders.some((o) => o.refundStatus === "pending" || !["done", "cancelled"].includes(o.status)),
    () => loadOrders(),
    15000
  );
  useDidShow(() => {
    if (role !== "user") return;
    const tab = consumeOrdersTabIntent();
    const nextTab = TAB_DEFS.find((item) => item.key === tab)?.key;
    if (nextTab) setEntry({ tab: nextTab });
    if (nextTab && nextTab !== activeTab) {
      selectTab(nextTab);
      skipDidShowOnceRef.current = false;
      return;
    }
    if (skipDidShowOnceRef.current) {
      skipDidShowOnceRef.current = false;
      return;
    }
    void loadOrders();
  });

  const handleOpenDetail = (order: Pick<OrderCard, "id">) => {
    void navigateToPage(`/pages/order-detail/index?id=${encodeURIComponent(order.id)}&from=orders`);
  };

  if (role === "worker") {
    return <WorkerOrdersPage hideBar />;
  }

  return (
    <View className="ordersPage">
      <View className="ordersPage__scroll">
        <View className="ordersPage__hero">
          <Text className="ordersPage__heroKicker">任务中心</Text>
          <View className="ordersPage__heroRow">
            <Text className="ordersPage__heroTitle">
              订单 <Text className="ordersPage__heroTitleAccent">历史</Text>
            </Text>
            <View className="ordersPage__search">
              <Text className="ordersPage__searchIcon">⌕</Text>
              <Input
                className="ordersPage__searchInput"
                value={keyword}
                onInput={(e) => setKeyword(String(e.detail.value ?? ""))}
                placeholder="搜索订单编号..."
                placeholderClass="ordersPage__searchPlaceholder"
              />
            </View>
          </View>
        </View>

        <OrderTabs entry={entry} activeTab={activeTab} counts={counts} onSelect={selectTab} />
        {/* 保持分类栏的兄弟节点固定，加载和空态仅更新结果区内部。 */}
        <View className="ordersPage__results">
          {loading ? <ListSkeleton /> : null}

          <View className="ordersPage__list">
            {!loading &&
              cards.slice(0, batch.size).map((o) => (
                <View
                  key={o.id}
                  className={`ordersPage__card ordersPage__card--${o.accent}`}
                  onClick={() => handleOpenDetail(o)}
                  aria-label={`订单：${o.orderNo}`}
                >
                  <View className="ordersPage__cardMain">
                    <View className="ordersPage__cover">
                      {o.coverImage ? (
                        <Image
                          className="ordersPage__coverImg"
                          lazyLoad
                          src={o.coverImage}
                          mode="aspectFill"
                        />
                      ) : (
                        <Text className="ordersPage__coverText">▣</Text>
                      )}
                    </View>
                    <View className="ordersPage__info">
                      <View className="ordersPage__infoTop">
                        <Text className="ordersPage__orderNo">{o.orderNo}</Text>
                        <View
                          className={`ordersPage__statusChip ordersPage__statusChip--${o.accent}`}
                        >
                          {o.unread && <View className="ordersPage__unreadDot" aria-label="未读" />}
                          <Text className="ordersPage__statusChipText">{o.statusLabel}</Text>
                        </View>
                      </View>
                      <Text className="ordersPage__title">{o.title}</Text>
                      <Text className="ordersPage__time">{o.createdAtText}</Text>
                    </View>
                  </View>

                  <View className="ordersPage__cardRight">
                    <View className="ordersPage__amountBlock">
                      <Text className="ordersPage__amount">{o.amountText}</Text>
                      <Text className="ordersPage__plan">{o.planText}</Text>
                    </View>
                    <View
                      className={`ordersPage__actionBtn ordersPage__actionBtn--${o.accent}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleOpenDetail(o);
                      }}
                    >
                      <Text className="ordersPage__actionText">{o.actionLabel}</Text>
                    </View>
                  </View>
                </View>
              ))}

            {!loading && batch.size >= cards.length && hasMore && (
              <View
                className="ordersPage__empty"
                onClick={() => {
                  if (!moreLoading) void loadOrders(true);
                }}
              >
                <Text className="ordersPage__emptyText">
                  {moreLoading ? "加载中…" : "加载更多"}
                </Text>
              </View>
            )}
            {!loading && batch.footer}
            {!loading && cards.length === 0 ? (
              <View className="ordersPage__empty">
                <Text className="ordersPage__emptyText">暂无订单，换个筛选项试试</Text>
              </View>
            ) : null}
          </View>
        </View>
      </View>

      <ContactSupportFab from="orders" role={role} />

      <LoginModal
        visible={loginOpen}
        onClose={() => setLoginOpen(false)}
        onLoginSuccess={() => {
          setLoginOpen(false);
          void loadOrders();
        }}
      />
    </View>
  );
};

export default OrdersPage;
