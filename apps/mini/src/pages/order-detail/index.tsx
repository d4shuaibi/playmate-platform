import { Agreement } from "../../components/Agreement";
import { ServiceTimer } from "../../components/ServiceTimer";
import { ServiceRoom } from "../../components/ServiceRoom";
import { club, go, warn, yuan } from "../../services/club";
import { useVisibleRefresh } from "../../hooks/useVisibleRefresh";
import { Fulfillment } from "./Fulfillment";
import { catalogPath } from "../../utils/catalog-label";
import { Textarea, View, Text, ScrollView, Image } from "@tarojs/components";
import { markOrdersRead } from "../../services/refund-inbox";
import Taro, { useRouter } from "@tarojs/taro";
import { useCallback, useEffect, useMemo, useState } from "react";
import "./index.scss";
import {
  sendFeedback,
  confirmMiniOrderClose,
  fetchMiniOrderDetail,
  requestMiniOrderRefund,
  requestMiniWechatPrepay,
  syncMiniOrderPayState,
  type MiniOrder,
  type MiniOrderStatus,
  type MiniRefundStatus
} from "../../services/orders";
import { miniImageSrc } from "../../services/mini-me";
import { navigateToPage } from "../../utils/tab-nav";

type ProgressStep = {
  key: string;
  label: string;
  done: boolean;
};

type StatusPresentation = {
  statusText: string;
  statusDesc: string;
  sessionText: string;
};

const STATUS_PRESENTATION: Record<MiniOrderStatus, StatusPresentation> = {
  pendingPay: {
    statusText: "待付款",
    statusDesc: "订单尚未完成支付，请尽快支付以便安排陪玩接单。",
    sessionText: "等待支付"
  },
  pendingTake: {
    statusText: "待接单",
    statusDesc: "已派单，正在等待打手确认。",
    sessionText: "已派单"
  },
  serving: {
    statusText: "进行中",
    statusDesc: "专业陪玩正在全力为您获取预期战利品，请保持通信畅通。",
    sessionText: "正在服务"
  },
  pendingDone: {
    statusText: "待验收",
    statusDesc:
      "陪玩已提交完成，请您核对服务结果；确认无误后可点击下方「确认结单」结束订单（非实体发货场景）。",
    sessionText: "等待验收"
  },
  done: {
    statusText: "已完成",
    statusDesc: "订单已完成，感谢使用。欢迎再次下单继续体验高阶服务。",
    sessionText: "服务完成"
  },
  cancelled: {
    statusText: "已取消",
    statusDesc: "该订单已取消，如需继续服务可重新下单。",
    sessionText: "订单关闭"
  }
};

/** 顶部进度条宽度（与接口返回的 progress 对齐） */
const computeProgressWidth = (steps: ProgressStep[]): string => {
  const lastDoneIndex = steps.reduce<number>((acc, step, index) => (step.done ? index : acc), -1);
  if (lastDoneIndex <= 0) return "0%";
  const denom = Math.max(steps.length - 1, 1);
  const pct = Math.min(100, (lastDoneIndex / denom) * 100);
  return `${pct}%`;
};

/** 金额展示（元） */
const formatMoney = (amount: number): string => {
  const text = amount.toLocaleString("zh-CN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
  return `¥ ${text}`;
};

const OrderDetailPage = () => {
  const router = useRouter();
  const openedFromOrders = router.params?.from === "orders";
  const orderId = String(router.params?.id ?? "").trim();
  const [template, configure] = useState("");
  const [milestone, select] = useState("next");
  const [subscribed, sub] = useState(false);
  useEffect(() => {
    if (process.env.TARO_ENV === "weapp")
      void club<string>("alerts")
        .then(configure)
        .catch(() => undefined);
  }, []);
  async function subscribe() {
    try {
      if (!template) throw Error("平台暂未配置订阅模板");
      // Taro 的跨端类型同时要求抖音参数；微信端只发送 tmplIds。
      const result = await Taro.requestSubscribeMessage({
        tmplIds: [template]
      } as Taro.requestSubscribeMessage.Option);
      if ((result as unknown as Record<string, string>)[template] !== "accept")
        return warn(Error("未授权订阅，请在订单页查看进度"));
      await club("alerts", { id: orderId, templateId: template, milestone });
      sub(true);
    } catch (e) {
      warn(e);
    }
  }

  const [refundText, writeRefund] = useState("");
  const [rating, rate] = useState(0),
    [text, change] = useState(""),
    [kind, choose] = useState<"review" | "complaint">();
  async function submitFeedback() {
    if (!detail || !kind) return;
    if (!text.trim() || (kind === "review" && !rating))
      return void Taro.showToast({ title: "请完善反馈信息", icon: "none" });
    try {
      setDetail(await sendFeedback(detail.id, kind, text, rating));
      choose(undefined);
      change("");
      void Taro.showToast({ title: "提交成功" });
    } catch (e) {
      void Taro.showToast({ title: e instanceof Error ? e.message : "提交失败", icon: "none" });
    }
  }
  const [detail, setDetail] = useState<MiniOrder | null>(null);
  const [loading, setLoading] = useState(true);

  const loadDetail = useCallback(async () => {
    if (!orderId) {
      setDetail(null);
      setLoading(false);
      return;
    }
    try {
      setLoading(true);
      const next = await fetchMiniOrderDetail(orderId);
      setDetail(next);
      return next;
    } catch (error: unknown) {
      setDetail(null);
      void Taro.showToast({
        title: error instanceof Error ? error.message : "加载订单失败",
        icon: "none"
      });
    } finally {
      setLoading(false);
    }
  }, [orderId]);

  useEffect(() => {
    // 只有主动打开某一笔订单才算阅读，下单跳转和支付、退款后的刷新不清除提醒。
    let active = true;
    void loadDetail().then((order) => {
      if (active && openedFromOrders && order?.id === orderId) markOrdersRead([order]);
    });
    return () => {
      active = false;
    };
  }, [loadDetail, openedFromOrders, orderId]);

  useEffect(() => {
    sub(false);
    select("next");
  }, [detail?.status, detail?.refundStatus]);
  const [stale, showStale] = useState(false);
  useVisibleRefresh(
    !!detail &&
      !loading &&
      (detail.refundStatus === "pending" || !["cancelled", "done"].includes(detail.status)),
    async () => {
      try {
        const next = await fetchMiniOrderDetail(orderId);
        setDetail((old) => (old && old.revision > next.revision ? old : next));
        showStale(false);
      } catch {
        showStale(true);
      }
    }
  );
  const runtimeStatus = detail?.status ?? "pendingPay";
  const refundPending = detail?.refundStatus === "pending";
  const statusInfo =
    detail?.status === "serving" && !detail.startedAt && !refundPending
      ? {
          sessionText: "准备中",
          statusText: "待开始",
          statusDesc: detail.startRequestedAt
            ? "打手已就绪，请确认后开始服务"
            : "打手已接单，等待申请开始"
        }
      : detail?.refundStatus === "approved"
        ? {
            statusText: "已退款",
            sessionText: "售后",
            statusDesc: "退款已原路退回，请查看支付账单。"
          }
        : refundPending
          ? {
              statusText: detail?.refundProcessing ? "退款处理中" : "退款待处理",
              sessionText: "售后",
              statusDesc: detail?.refundProcessing
                ? "客服已发起退款，等待微信确认退款结果。"
                : "退款申请已提交，请等待客服审核。"
            }
          : detail?.needsChoice && runtimeStatus === "pendingTake"
            ? {
                statusText: "待重新选择",
                sessionText: "自选打手",
                statusDesc: "原选打手无法接单，请确认下一步。"
              }
            : detail?.disputeReason && !detail.disputeResult && runtimeStatus === "pendingDone"
              ? {
                  statusText: "验收异议处理中",
                  sessionText: "客服处理中",
                  statusDesc: "订单已暂停结算，处理后再由您验收。"
                }
              : runtimeStatus === "pendingTake" && !detail?.assignedWorkerId
                ? {
                    statusText: "待分配",
                    sessionText: "客服派单",
                    statusDesc: detail?.preferredWorkerName
                      ? "原选打手未接单，已转客服安排。"
                      : "支付成功，客服正在为您安排打手。"
                  }
                : STATUS_PRESENTATION[runtimeStatus];
  const progressSteps: ProgressStep[] =
    detail?.progress?.map((step) => ({
      key: step.key,
      label: step.label,
      done: Boolean(step.done)
    })) ?? [];

  const progressWidth = useMemo(() => computeProgressWidth(progressSteps), [progressSteps]);

  const refundLabelForStatus = (status: MiniRefundStatus): string => {
    if (status === "pending") return "";
    if (status === "approved") return "已退款";
    if (status === "rejected") return "退款被拒";
    return "";
  };

  const refundHint = detail ? refundLabelForStatus(detail.refundStatus) : "";

  /** 是否允许发起退款申请（业务规则与后端一致） */
  const canRequestRefund = (order: MiniOrder): boolean => {
    if (order.refundStatus === "pending" || order.refundStatus === "approved") return false;
    if (order.status === "cancelled") return false;
    if (order.paidAmount <= 0) return false;
    return true;
  };

  const handleCopyOrderNo = () => {
    if (!detail?.orderNo) return;
    void Taro.setClipboardData({ data: detail.orderNo });
    void Taro.showToast({ title: "已复制订单号", icon: "none" });
  };

  const handleApplyRefund = async () => {
    if (!detail || !canRequestRefund(detail)) return;
    try {
      const reasons = [
        "不再需要",
        "等待时间太长",
        "打手无法履约",
        "服务与约定不符",
        "其他（联系客服补充）"
      ];
      const selected = await Taro.showActionSheet({ itemList: reasons }).catch(() => null);
      if (!selected) return;
      const reason = [reasons[selected.tapIndex], refundText.trim()].filter(Boolean).join(" · ");
      if (
        !(
          await Taro.showModal({
            title: "申请退款？",
            content:
              reason + "，原路退回实付 " + formatMoney(detail.paidAmount) + "，审核期间暂停服务。"
          })
        ).confirm
      )
        return;
      await requestMiniOrderRefund(detail.id, reason);
      void Taro.showToast({ title: "已提交退款申请", icon: "success" });
      await loadDetail();
    } catch (error: unknown) {
      void Taro.showToast({
        title: error instanceof Error ? error.message : "申请失败",
        icon: "none"
      });
    }
  };

  const handleContactService = () => {
    const idParam = orderId || detail?.id || "";
    void navigateToPage(
      `/pages/customer-service/index?from=order-detail&id=${encodeURIComponent(idParam)}`
    );
  };

  const handleConfirmCloseOrder = async () => {
    if (!detail || detail.status !== "pendingDone") return;
    try {
      const result = await Taro.showModal({
        title: "确认服务已完成？",
        content: "请核对服务约定、交付截图和说明。确认后将进入收益结算。如有问题请先提出异议。",
        confirmText: "确认完成",
        cancelText: "返回核对"
      });
      if (!result.confirm) return;
      await confirmMiniOrderClose(detail.id);
      void Taro.showToast({ title: "已确认结单", icon: "success" });
      await loadDetail();
    } catch (error: unknown) {
      void Taro.showToast({
        title: error instanceof Error ? error.message : "结单失败",
        icon: "none"
      });
    }
  };

  /** 微信支付：服务端 JSAPI 下单 + 小程序 requestPayment（见微信支付商户文档） */
  const handleWechatPay = async () => {
    if (process.env.TARO_ENV === "h5")
      return void Taro.showToast({ title: "预览版暂未开放下单和支付", icon: "none" });
    if (!detail || detail.status !== "pendingPay") return;
    const confirmed = await Taro.showModal({
      title: "支付确认",
      content: "未满18周岁禁止下单。继续支付即表示您确认本人已满18周岁。",
      confirmText: "确认支付",
      cancelText: "取消"
    });
    if (!confirmed.confirm) return;
    try {
      const prepay = await requestMiniWechatPrepay(detail.id);
      if (prepay.mockPaid) {
        void Taro.showToast({ title: "支付成功", icon: "success" });
        await loadDetail();
        return;
      }
      await Taro.requestPayment({
        timeStamp: prepay.payment.timeStamp,
        nonceStr: prepay.payment.nonceStr,
        package: prepay.payment.package,
        signType: prepay.payment.signType,
        paySign: prepay.payment.paySign
      });
      void Taro.showToast({ title: "支付完成", icon: "success" });
      // 主动查单兜底：微信异步通知可能延迟，轮询同步直到不再是待付款
      for (let i = 0; i < 3; i += 1) {
        try {
          const latest = await syncMiniOrderPayState(detail.id);
          if (latest.status !== "pendingPay") break;
        } catch {
          // 查单失败不阻断，继续重试 / 最终以 loadDetail 为准
        }
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
      await loadDetail();
    } catch (error: unknown) {
      const errMsg =
        typeof error === "object" && error !== null && "errMsg" in error
          ? String((error as { errMsg?: string }).errMsg ?? "")
          : error instanceof Error
            ? error.message
            : "";
      const cancelled =
        errMsg.includes("cancel") || errMsg.includes("取消") || errMsg.includes("fail cancel");
      void Taro.showToast({
        title: cancelled ? "已取消支付" : error instanceof Error ? error.message : "支付失败",
        icon: "none"
      });
    }
  };

  if (!orderId) {
    return (
      <View className="orderDetail">
        <View className="orderDetail__emptyHint">
          <Text className="orderDetail__emptyHintText">缺少订单参数</Text>
        </View>
      </View>
    );
  }

  if (loading || !detail) {
    return (
      <View className="orderDetail">
        <View className="orderDetail__emptyHint">
          <Text className="orderDetail__emptyHintText">{loading ? "加载中…" : "订单暂不可用"}</Text>
          {!loading && (
            <View className="flow-action" onClick={() => void loadDetail()}>
              重新加载
            </View>
          )}
        </View>
      </View>
    );
  }

  function help(o: MiniOrder) {
    const itemList = [
      "长时间无人接单",
      "服务未达约定",
      "更换打手",
      "申请退款",
      "举报打手",
      "其他问题"
    ];
    void Taro.showActionSheet({ itemList })
      .then(({ tapIndex: i }) => {
        if (i === 3 && canRequestRefund(o)) return void handleApplyRefund();
        if (i === 4 && !o.complaint && o.paidAmount > 0) {
          choose("complaint");
          change("");
          return;
        }
        if (i === 1 && o.status === "pendingDone" && !o.disputeReason && !refundPending)
          return void Taro.showToast({ title: "请在验收与交付中提交异议", icon: "none" });
        go(
          "/pages/club/index?mode=tickets&orderId=" +
            encodeURIComponent(o.id) +
            "&topic=" +
            encodeURIComponent(itemList[i])
        );
      })
      .catch(() => undefined);
  }
  const refundDisabled = !canRequestRefund(detail);

  return (
    <View className="orderDetail">
      <ScrollView className="orderDetail__scroll" scrollY enhanced showScrollbar={false}>
        <View className="orderDetail__section orderDetail__statusSection">
          <View className="orderDetail__sessionTag">
            <View className="orderDetail__sessionDot" />
            <Text className="orderDetail__sessionText">{statusInfo.sessionText}</Text>
          </View>
          <Text className="orderDetail__statusTitle">{statusInfo.statusText}</Text>
          <Text className="orderDetail__statusDesc">{statusInfo.statusDesc}</Text>

          {refundHint ? (
            <View className="orderDetail__refundBanner">
              <Text className="orderDetail__refundBannerText">{refundHint}</Text>
            </View>
          ) : null}

          {!refundPending && (
            <View className="orderDetail__progressWrap">
              <View className="orderDetail__progressLine">
                <View className="orderDetail__progressLineFill" style={{ width: progressWidth }} />
              </View>
              <View className="orderDetail__progressRow">
                {progressSteps.map((step) => (
                  <View key={step.key} className="orderDetail__progressItem">
                    <View
                      className={`orderDetail__progressDot ${step.done ? "orderDetail__progressDot--done" : ""}`}
                    />
                    <Text
                      className={`orderDetail__progressLabel ${
                        step.done ? "orderDetail__progressLabel--done" : ""
                      }`}
                    >
                      {step.label}
                    </Text>
                  </View>
                ))}
              </View>
            </View>
          )}
        </View>

        <View className="orderDetail__section orderDetail__productSection">
          <View className="orderDetail__coverWrap">
            <Image
              className="orderDetail__cover"
              src={miniImageSrc(detail.coverImage)}
              mode="aspectFill"
            />
            <View className="orderDetail__coverMask" />
            <View className="orderDetail__coverMeta">
              <Text className="orderDetail__packageTag">{detail.packageTag}</Text>
              <Text className="orderDetail__serviceTitle">{detail.serviceTitle}</Text>
              {detail.gamePlatform && (
                <View style={{ color: "#cbb8f8", fontSize: "12px", marginTop: "5px" }}>
                  {catalogPath(detail)}
                </View>
              )}
              <Text className="orderDetail__serviceAmount">{formatMoney(detail.amount)}</Text>
            </View>
          </View>
          <View className="orderDetail__productBottom">
            <View>
              <Text className="orderDetail__smallLabel">服务数量</Text>
              <Text className="orderDetail__quantity">{detail.quantityText}</Text>
            </View>
          </View>
        </View>

        <View className="flow-card">
          {stale && <View onClick={() => void loadDetail()}>状态更新失败，点击重试</View>}
          {detail.status === "serving" &&
            !detail.startedAt &&
            detail.startRequestedAt &&
            !refundPending && (
              <View
                className="flow-action"
                onClick={async () => {
                  if (
                    (
                      await Taro.showModal({
                        title: "确认开始服务？",
                        content: "确认后将开始记录服务时间。"
                      })
                    ).confirm
                  )
                    void club("begin", { id: detail.id, confirm: true })
                      .then(() => loadDetail())
                      .catch(warn);
                }}
              >
                确认开始服务
              </View>
            )}
          {detail.status === "pendingDone" && !!detail.autoHours && detail.submittedAt && (
            <View className="flow-card">
              {detail.disputeReason || detail.complaint
                ? "请手动核对并验收"
                : "无争议自动验收时间 " +
                  new Date(
                    Date.parse(detail.submittedAt) + detail.autoHours * 3600000
                  ).toLocaleString()}
            </View>
          )}
          <Agreement order={detail} reload={loadDetail} />
          {detail.startedAt && !refundDisabled && (
            <View className="flow-card">
              <View className="flow-title">退款补充说明（选填）</View>
              <Textarea
                className="flow-field multi"
                maxlength={240}
                value={refundText}
                onInput={(e) => writeRefund(e.detail.value)}
                placeholder="需要退款时，请注明约定内容和实际差异，点击申请退款后提交"
              />
            </View>
          )}
          <ServiceTimer key={detail.id} order={detail} refresh={loadDetail} />
          <ServiceRoom key={detail.id + detail.assignedWorkerId} order={detail} />
          <Fulfillment order={detail} onUpdate={setDetail} />
          {(detail.discountFen ?? 0) > 0 && (
            <View className="flow-copy">
              原价 {yuan(Math.round(detail.amount * 100) + (detail.discountFen ?? 0))} · 已优惠{" "}
              {yuan(detail.discountFen ?? 0)}
            </View>
          )}
          <View className="flow-links">
            <Text
              onClick={() =>
                go("/pages/club/index?mode=tickets&orderId=" + encodeURIComponent(orderId))
              }
            >
              本单工单 ›
            </Text>
            <Text onClick={() => help(detail)}>订单有问题？</Text>
            {detail.status === "done" && detail.productId && (
              <Text
                onClick={() =>
                  go(
                    "/pages/checkout/index?id=" +
                      encodeURIComponent(detail.productId) +
                      "&again=" +
                      encodeURIComponent(orderId)
                  )
                }
              >
                再来一单 ›
              </Text>
            )}
          </View>
          {process.env.TARO_ENV === "weapp" &&
            !!template &&
            (detail.status !== "done" || refundPending) &&
            detail.status !== "cancelled" && (
              <>
                {" "}
                {!subscribed && (
                  <View className="flow-links">
                    {[
                      ["next", "下一变化"],
                      ...(detail.status === "pendingTake" ? [["serving", "开始服务"]] : []),
                      ...(["serving", "pendingTake"].includes(detail.status)
                        ? [["pendingDone", "待验收"]]
                        : []),
                      ...(refundPending ? [["refund", "退款结果"]] : [])
                    ].map(([v, l]) => (
                      <Text key={v} onClick={() => select(v)}>
                        {v === milestone ? "● " : ""}
                        {l}
                      </Text>
                    ))}
                  </View>
                )}
                <View
                  className="flow-copy"
                  onClick={() => {
                    if (!subscribed) void subscribe();
                  }}
                >
                  {subscribed
                    ? "已订阅所选节点一次提醒"
                    : template
                      ? "订阅所选节点（每单保留最近一次授权）›"
                      : "订阅提醒暂未开放"}
                </View>
              </>
            )}
          <View className="flow-title">服务安排</View>
          {detail.gameId && (
            <View>
              游戏 ID {detail.gameId} · {detail.region}
            </View>
          )}
          {detail.note && <View>备注 {detail.note}</View>}
          {detail.preferredWorkerName && (
            <View>
              下单自选 · {detail.preferredWorkerName}
              {runtimeStatus === "pendingPay"
                ? detail.allowReplacement
                  ? "（无法接单时转客服）"
                  : "（无法接单时由您重选）"
                : ""}
            </View>
          )}
          <View>
            服务人员
            {detail.workerName ||
              (detail.assignedWorkerId
                ? "认证打手 · " + detail.assignedWorkerId.slice(-6)
                : refundPending
                  ? "—"
                  : runtimeStatus === "pendingPay" && detail.preferredWorkerName
                    ? "待付款后指派"
                    : detail.needsChoice
                      ? "等待您选择"
                      : "客服统一安排")}
          </View>
          {detail.rules && <View className="flow-copy">{detail.rules}</View>}
          <View className="flow-links">
            <Text onClick={() => void loadDetail()}>刷新进度</Text>
            {detail.status === "done" && !detail.rating && (
              <Text
                onClick={() => {
                  change("");
                  choose("review");
                }}
              >
                评价服务
              </Text>
            )}
            {detail.paidAmount > 0 && !detail.complaint && (
              <Text
                onClick={() => {
                  change("");
                  choose("complaint");
                }}
              >
                提交投诉
              </Text>
            )}
          </View>
          {detail.rating && (
            <View>
              我的评价 · {detail.rating} 星 {detail.review}
            </View>
          )}
          {detail.complaint && (
            <View>
              投诉内容 {detail.complaint}
              <View>处理结果 {detail.resolution || "等待客服处理"}</View>
            </View>
          )}
          {kind && (
            <View>
              <View className="flow-title">{kind === "review" ? "服务评价" : "订单投诉"}</View>
              {kind === "review" && (
                <View className="flow-links">
                  {[1, 2, 3, 4, 5].map((i) => (
                    <Text
                      key={i}
                      className={rating === i ? "flow-active" : ""}
                      onClick={() => rate(i)}
                    >
                      {i}星
                    </Text>
                  ))}
                </View>
              )}
              {kind === "review" && (
                <View className="flow-links">
                  {["技术好", "态度好", "效率高", "沟通顺畅"].map((t) => (
                    <Text
                      key={t}
                      onClick={() =>
                        change(
                          text.includes("【" + t + "】")
                            ? text.replace("【" + t + "】", "")
                            : ("【" + t + "】" + text).slice(0, 500)
                        )
                      }
                    >
                      {text.includes("【" + t + "】") ? "✓ " : ""}
                      {t}
                    </Text>
                  ))}
                </View>
              )}
              <Textarea
                className="flow-field multi"
                maxlength={500}
                value={text}
                onInput={(e) => change(e.detail.value)}
                placeholder={kind === "review" ? "请描述服务体验" : "请说明问题、发生时间及诉求"}
              />
              <View className="flow-action" onClick={submitFeedback}>
                确认提交
              </View>
              <Text onClick={() => choose(undefined)}>取消</Text>
            </View>
          )}
        </View>
        <View className="orderDetail__deliveryWrap">
          <View className="orderDetail__deliveryHeader">
            <Text className="orderDetail__smallLabel">预期结果交付</Text>
            <Text className="orderDetail__liveText">服务清单</Text>
          </View>
          <View className="orderDetail__section orderDetail__deliverySection">
            {detail.deliveries.length === 0 ? (
              <Text className="orderDetail__deliveryEmpty">暂无交付项说明</Text>
            ) : (
              detail.deliveries.map((item) => (
                <View key={item.id} className="orderDetail__deliveryItem">
                  <Text
                    className={`orderDetail__deliveryDot ${item.done ? "orderDetail__deliveryDot--done" : ""}`}
                  >
                    •
                  </Text>
                  <Text className="orderDetail__deliveryText">{item.text}</Text>
                </View>
              ))
            )}
          </View>
        </View>

        <View className="orderDetail__section orderDetail__manifestSection">
          <View className="orderDetail__manifestTitleRow">
            <Text className="orderDetail__manifestIcon">ⓘ</Text>
            <Text className="orderDetail__smallLabel">订单信息</Text>
          </View>

          <View
            className="orderDetail__kvRow"
            onClick={handleCopyOrderNo}
            aria-label="复制订单编号"
          >
            <Text className="orderDetail__kvKey">订单编号</Text>
            <View className="orderDetail__kvValueWrap">
              <Text className="orderDetail__kvValue">{detail.orderNo}</Text>
              <Text className="orderDetail__copyIcon">⧉</Text>
            </View>
          </View>

          <View className="orderDetail__kvRow">
            <Text className="orderDetail__kvKey">下单时间</Text>
            <Text className="orderDetail__kvValue">{detail.createdAt}</Text>
          </View>

          <View className="orderDetail__kvRow">
            <Text className="orderDetail__kvKey">支付方式</Text>
            <Text className="orderDetail__kvValue">{detail.payMethod}</Text>
          </View>

          <View className="orderDetail__totalRow">
            <Text className="orderDetail__totalLabel">
              {detail.refundStatus === "approved"
                ? "已原路退回"
                : refundPending
                  ? detail.refundProcessing
                    ? "预计退回"
                    : "申请退款"
                  : detail.status === "pendingPay"
                    ? "待支付"
                    : detail.paidAmount
                      ? "实付金额"
                      : "未支付"}
            </Text>
            <Text className="orderDetail__totalValue">
              {formatMoney(detail.status === "pendingPay" ? detail.amount : detail.paidAmount)}
            </Text>
          </View>
        </View>
      </ScrollView>

      <View className="orderDetail__footerDock">
        {detail.status === "pendingPay" ? (
          <View className="orderDetail__payBtnWrap">
            <View
              className="orderDetail__payBtn"
              onClick={() => void handleWechatPay()}
              aria-label="微信支付"
            >
              <Text className="orderDetail__payBtnText">微信支付</Text>
            </View>
          </View>
        ) : null}

        {detail.status === "pendingDone" &&
        (!detail.disputeReason || detail.disputeResult) &&
        detail.refundStatus !== "pending" ? (
          <View
            className="orderDetail__confirmCloseBtn"
            onClick={() => void handleConfirmCloseOrder()}
            aria-label="确认结单"
          >
            <Text className="orderDetail__confirmCloseBtnText">确认结单</Text>
          </View>
        ) : null}

        <View className="orderDetail__footer">
          <View
            className={`orderDetail__secondaryBtn ${refundDisabled ? "orderDetail__secondaryBtn--disabled" : ""}`}
            onClick={() => {
              if (refundDisabled) return;
              void handleApplyRefund();
            }}
            aria-label="申请退款"
            aria-disabled={refundDisabled}
          >
            <Text className="orderDetail__secondaryBtnText">申请退款</Text>
          </View>
          <View
            className="orderDetail__primaryBtn"
            onClick={handleContactService}
            aria-label="联系客服"
          >
            <Text className="orderDetail__primaryBtnText">联系客服</Text>
          </View>
        </View>
      </View>
    </View>
  );
};

export default OrderDetailPage;
