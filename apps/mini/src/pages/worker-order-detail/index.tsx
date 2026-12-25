import { ServiceTimer } from "../../components/ServiceTimer";
import { ServiceRoom } from "../../components/ServiceRoom";
import { useVisibleRefresh } from "../../hooks/useVisibleRefresh";
import { useWorkerRefresh } from "../../hooks/useWorkerRefresh";
import { catalogPath } from "../../utils/catalog-label";
import { View, Text, ScrollView, Image, Textarea } from "@tarojs/components";
import Taro, { useRouter } from "@tarojs/taro";
import { useCallback, useRef, useState } from "react";
import "./index.scss";
import { getRole } from "../../utils/role";
import { navigateToPage } from "../../utils/tab-nav";
import {
  declineOrder,
  completeWorkerOrder,
  fetchWorkerOrderDetail,
  startWorkerOrder,
  type WorkerOrderDetail,
  type WorkerOrderStage
} from "../../services/worker-workbench";

type WorkerProgressStep = {
  key: string;
  label: string;
  done: boolean;
  active: boolean;
};

type WorkerStatusPresentation = {
  title: string;
  description: string;
  sessionText: string;
};

const STAGE_PRESENTATION: Record<WorkerOrderStage, WorkerStatusPresentation> = {
  pool: {
    title: "待开始",
    description: "订单已指派给你，点击开始执行后进入执行阶段。",
    sessionText: "等待确认"
  },
  serving: {
    title: "进行中",
    description: "订单执行中，请按任务目标推进并保持与用户沟通。",
    sessionText: "正在服务"
  },
  pending_done: {
    title: "待验收",
    description: "您已提交完成，等待老板确认结单与结算。",
    sessionText: "等待验收"
  },
  done: {
    title: "已完成",
    description: "订单已完结，收益计入统计。如有争议请联系客服。",
    sessionText: "服务完成"
  }
};

/** 金额展示 */
const formatMoney = (amount: number): string => {
  const text = amount.toLocaleString("zh-CN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
  return `¥ ${text}`;
};

/** 顶部进度条宽度 */
const lineWidthForStage = (stage: WorkerOrderStage): string => {
  if (stage === "pool") return "12%";
  if (stage === "serving") return "52%";
  if (stage === "pending_done") return "88%";
  return "100%";
};

/** 步骤条状态 */
const buildProgressSteps = (stage: WorkerOrderStage): WorkerProgressStep[] => {
  return [
    {
      key: "accept",
      label: "待处理",
      done: stage !== "pool",
      active: stage === "pool"
    },
    {
      key: "run",
      label: "进行中",
      done: stage === "serving" || stage === "pending_done" || stage === "done",
      active: stage === "serving"
    },
    {
      key: "finish",
      label: "已完成",
      done: stage === "done",
      active: stage === "pending_done" || stage === "done"
    }
  ];
};

const BOSS_STATUS_LABEL: Record<string, string> = {
  pendingPay: "待付款",
  pendingTake: "待接单",
  serving: "服务中",
  pendingDone: "待结单",
  done: "已完成",
  cancelled: "已取消"
};

const WorkerOrderDetailPage = () => {
  const role = getRole();
  const router = useRouter();
  const orderId = String(router.params?.id ?? "").trim();

  const [detail, setDetail] = useState<WorkerOrderDetail | null>(null);
  const [loading, setLoading] = useState(true);

  const generation = useRef(0);
  const loadDetail = useCallback(
    async (silent = false) => {
      const id = ++generation.current;
      if (!orderId) {
        setDetail(null);
        setLoading(false);
        return;
      }
      try {
        if (!silent) setLoading(true);
        const next = await fetchWorkerOrderDetail(orderId);
        if (id !== generation.current) return;
        setDetail(next);
      } catch (error: unknown) {
        if (silent || id !== generation.current) return false;
        setDetail(null);
        void Taro.showToast({
          title: error instanceof Error ? error.message : "加载失败",
          icon: "none"
        });
        return false;
      } finally {
        setLoading(false);
      }
    },
    [orderId]
  );

  useWorkerRefresh(loadDetail, orderId);
  useVisibleRefresh(
    role === "worker" &&
      !!detail &&
      !loading &&
      detail.status !== "done" &&
      detail.status !== "cancelled",
    async () => {
      if ((await loadDetail(true)) === false) await loadDetail(false);
    }
  );

  const handleContactService = () => {
    void navigateToPage(
      `/pages/customer-service/index?from=worker-order-detail&id=${encodeURIComponent(orderId)}`
    );
  };

  const handleStartOrder = async () => {
    if (!detail || detail.workerStage !== "pool") return;
    try {
      const next = await startWorkerOrder(detail.id);
      generation.current++;
      setDetail(next);
      void Taro.showToast({ title: "已开始执行", icon: "success" });
    } catch (error: unknown) {
      void Taro.showToast({
        title: error instanceof Error ? error.message : "接单失败",
        icon: "none"
      });
    }
  };

  const [photos, setPhotos] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const [sending, send] = useState(false);
  async function pickPhoto() {
    try {
      const result = await Taro.chooseImage({ count: 3 - photos.length, sizeType: ["compressed"] });
      setPhotos((old) => [...old, ...result.tempFilePaths].slice(0, 3));
    } catch {
      void Taro.showToast({ title: "未添加截图", icon: "none" });
    }
  }
  const handleConfirmDone = async () => {
    if (!detail || detail.workerStage !== "serving") return;
    if (detail.timer?.paused || detail.timer?.request)
      return void Taro.showToast({ title: "请先恢复计时或处理暂停申请", icon: "none" });
    if (sending) return;
    if (!photos.length || !note.trim())
      return void Taro.showToast({ title: "请上传截图并填写说明", icon: "none" });
    send(true);
    try {
      const images = await Promise.all(
        photos.map(async (filePath) => {
          // 大图先压缩，避免三张原始截图一并通过云托管请求。
          if (process.env.TARO_ENV === "weapp") {
            const fs = Taro.getFileSystemManager();
            const size = () => Number((fs.statSync(filePath) as { size: number }).size);
            if (size() > 700 * 1024) {
              const original = filePath;
              for (const quality of [80, 60, 40]) {
                const result = await Taro.compressImage({ src: original, quality });
                filePath = result.tempFilePath;
                if (size() <= 700 * 1024) break;
              }
            }
          }
          const file = await new Promise<{ data: unknown }>((resolve, reject) => {
            if (process.env.TARO_ENV === "h5") {
              void fetch(filePath)
                .then((res) => res.blob())
                .then((blob) => {
                  const reader = new FileReader();
                  reader.onload = () => resolve({ data: String(reader.result).split(",")[1] });
                  reader.onerror = () => reject(Error("截图读取失败"));
                  reader.readAsDataURL(blob);
                })
                .catch(reject);
              return;
            }
            Taro.getFileSystemManager().readFile({
              filePath,
              encoding: "base64",
              success: resolve,
              fail: () => reject(Error("截图读取失败，请重新选择"))
            });
          });
          if (typeof file.data !== "string" || file.data.length > 7000000)
            throw Error("单张截图不得超过5MB");
          return file.data;
        })
      );
      const next = await completeWorkerOrder(detail.id, note.trim(), images);
      generation.current++;
      setDetail(next);
      void Taro.showToast({ title: "已提交完成", icon: "success" });
    } catch (error: unknown) {
      void Taro.showToast({
        title: error instanceof Error ? error.message : "提交失败",
        icon: "none"
      });
    } finally {
      send(false);
    }
  };

  if (role !== "worker") {
    void Taro.switchTab({ url: "/pages/orders/index" });
    return <View className="workerOrderDetail" />;
  }

  if (!orderId) {
    return (
      <View className="workerOrderDetail">
        <Text className="workerOrderDetail__hint">缺少订单参数</Text>
      </View>
    );
  }

  if (loading || !detail) {
    return (
      <View className="workerOrderDetail">
        <Text className="workerOrderDetail__hint">{loading ? "加载中…" : "订单不可用"}</Text>
        {!loading && (
          <View className="flow-action" onClick={() => void loadDetail()}>
            重新加载
          </View>
        )}
      </View>
    );
  }

  const stage = detail.workerStage;
  const statusInfo = STAGE_PRESENTATION[stage];
  const progressSteps = buildProgressSteps(stage);
  const lineWidth = lineWidthForStage(stage);

  const directives = detail.deliveries.map((d) => d.text).filter(Boolean);

  const renderPrimaryAction = () => {
    if (detail.refundStatus === "pending")
      return <Text className="workerOrderDetail__secondaryBtnText">退款处理中</Text>;
    if (stage === "pool") {
      return (
        <View className="workerOrderDetail__primaryBtn" onClick={() => void handleStartOrder()}>
          <Text className="workerOrderDetail__primaryBtnText">确认接单</Text>
        </View>
      );
    }
    if (stage === "serving") {
      return (
        <View className="workerOrderDetail__primaryBtn" onClick={() => void handleConfirmDone()}>
          <Text className="workerOrderDetail__primaryBtnText">
            {sending ? "正在提交…" : "提交验收"}
          </Text>
        </View>
      );
    }
    if (stage === "pending_done") {
      return (
        <View className="workerOrderDetail__primaryBtn workerOrderDetail__primaryBtn--muted">
          <Text className="workerOrderDetail__primaryBtnText">
            {detail.disputeReason && !detail.disputeResult ? "客服处理异议中" : "等待老板结单"}
          </Text>
        </View>
      );
    }
    return (
      <View className="workerOrderDetail__primaryBtn workerOrderDetail__primaryBtn--muted">
        <Text className="workerOrderDetail__primaryBtnText">已完结</Text>
      </View>
    );
  };

  return (
    <View className="workerOrderDetail">
      <ScrollView className="workerOrderDetail__scroll" scrollY enhanced showScrollbar={false}>
        <View className="workerOrderDetail__statusSection">
          <View className="workerOrderDetail__progressWrap">
            <View className="workerOrderDetail__line">
              <View className="workerOrderDetail__lineFill" style={{ width: lineWidth }} />
            </View>
            <View className="workerOrderDetail__stepRow">
              {progressSteps.map((step) => (
                <View key={step.key} className="workerOrderDetail__stepItem">
                  <View
                    className={`workerOrderDetail__stepDot ${step.done ? "workerOrderDetail__stepDot--done" : ""} ${
                      step.active ? "workerOrderDetail__stepDot--active" : ""
                    }`}
                  />
                  <Text
                    className={`workerOrderDetail__stepText ${
                      step.active
                        ? "workerOrderDetail__stepText--active"
                        : step.done
                          ? "workerOrderDetail__stepText--done"
                          : ""
                    }`}
                  >
                    {step.label}
                  </Text>
                </View>
              ))}
            </View>
          </View>
        </View>

        <View className="workerOrderDetail__hero">
          <Text className="workerOrderDetail__heroTag">{statusInfo.sessionText}</Text>
          <View className="workerOrderDetail__heroMain">
            <View>
              <Text className="workerOrderDetail__heroTitle">{detail.serviceTitle}</Text>
              {detail.gamePlatform && (
                <View style={{ color: "#cbb8f8", fontSize: "12px", marginTop: "5px" }}>
                  {catalogPath(detail)}
                </View>
              )}
              <Text className="workerOrderDetail__heroSubtitle">{detail.packageTag}</Text>
            </View>
            <View className="workerOrderDetail__incomeBlock">
              <Text className="workerOrderDetail__incomeLabel">预计收益</Text>
              <Text className="workerOrderDetail__incomeValue">{formatMoney(detail.amount)}</Text>
            </View>
          </View>
          <Text className="workerOrderDetail__heroStatus">{statusInfo.title}</Text>
          <Text className="workerOrderDetail__heroDesc">{statusInfo.description}</Text>
        </View>

        <ServiceTimer key={detail.id} order={detail} worker refresh={() => loadDetail(true)} />
        <ServiceRoom key={detail.id + detail.assignedWorkerId} order={detail} worker />
        <View className="workerOrderDetail__section">
          <View className="workerOrderDetail__sectionTitleRow">
            <Text className="workerOrderDetail__sectionIcon">✓</Text>
            <Text className="workerOrderDetail__sectionTitle">任务目标</Text>
          </View>
          <View className="workerOrderDetail__directiveList">
            {directives.length === 0 ? (
              <Text className="workerOrderDetail__hintInline">暂无明细，参见商品说明</Text>
            ) : (
              directives.map((directive) => (
                <View key={directive} className="workerOrderDetail__directiveItem">
                  <View className="workerOrderDetail__directiveDot" />
                  <Text className="workerOrderDetail__directiveText">{directive}</Text>
                </View>
              ))
            )}
          </View>
        </View>

        <View className="workerOrderDetail__section">
          <View className="flow-copy">
            {detail.gameId} · {detail.region} {detail.note}
          </View>
          {stage === "pool" && (detail.waitSeconds ?? 0) >= (detail.remind ?? 1) * 60 && (
            <View className="flow-copy">
              老板已等待超过 {detail.remind ?? 1} 分钟，请及时接单或拒单。
            </View>
          )}
          {stage === "serving" && detail.refundStatus !== "pending" && (
            <View className="flow-card">
              <View className="flow-title">交付凭证</View>
              <View className="flow-copy">
                上传 1～3 张结算截图，单张不超过 5 MB，请遮挡无关个人信息。点击缩略图移除。
              </View>
              {photos.map((path) => (
                <Image
                  key={path}
                  src={path}
                  mode="aspectFill"
                  style={{ width: "78px", height: "78px", marginRight: "8px" }}
                  onClick={() => setPhotos(photos.filter((i) => i !== path))}
                />
              ))}
              {photos.length < 3 && (
                <View className="flow-action" onClick={() => void pickPhoto()}>
                  ＋ 添加截图
                </View>
              )}
              <Textarea
                className="flow-field multi"
                maxlength={500}
                placeholder="填写实际完成情况（必填）"
                value={note}
                onInput={(e) => setNote(e.detail.value)}
              />
              {sending && <View>正在提交凭证…</View>}
            </View>
          )}
          {detail.deliveryNote && (
            <View className="flow-copy">
              已交付 {detail.proofCount} 张截图 · {detail.deliveryNote}
            </View>
          )}
          {detail.disputeReason && (
            <View className="flow-copy">
              验收异议：{detail.disputeReason} · {detail.disputeResult || "客服处理中，暂停结算"}
            </View>
          )}
          {stage === "pool" && detail.refundStatus !== "pending" && (
            <View
              className="flow-action"
              onClick={async () => {
                const reasons = [
                  "当前时间冲突",
                  "区服不匹配",
                  "无法满足服务要求",
                  "其他原因，需客服协调"
                ];
                const res = await Taro.showActionSheet({ itemList: reasons }).catch(() => null);
                if (!res) return;
                const reason = reasons[res.tapIndex];
                if (
                  !(await Taro.showModal({ title: "确认拒单并退回客服？", content: reason }))
                    .confirm
                )
                  return;
                try {
                  await declineOrder(detail.id, reason);
                  void Taro.navigateBack();
                } catch (e) {
                  void Taro.showToast({
                    title: e instanceof Error ? e.message : "拒单失败",
                    icon: "none"
                  });
                }
              }}
            >
              拒单并说明原因
            </View>
          )}
          <View className="workerOrderDetail__sectionTitleRow">
            <Text className="workerOrderDetail__sectionIcon">ⓘ</Text>
            <Text className="workerOrderDetail__sectionTitle">订单信息</Text>
          </View>
          <View className="workerOrderDetail__kvRow">
            <Text className="workerOrderDetail__kvKey">订单编号</Text>
            <Text className="workerOrderDetail__kvValue">{detail.orderNo}</Text>
          </View>
          <View className="workerOrderDetail__kvRow">
            <Text className="workerOrderDetail__kvKey">指派时间</Text>
            <Text className="workerOrderDetail__kvValue">
              {detail.assignedAt?.trim() ? detail.assignedAt : "尚未指派"}
            </Text>
          </View>
          <View className="workerOrderDetail__kvRow">
            <Text className="workerOrderDetail__kvKey">服务类型</Text>
            <Text className="workerOrderDetail__serviceType">{detail.packageTag}</Text>
          </View>
          <View className="workerOrderDetail__kvRow">
            <Text className="workerOrderDetail__kvKey">老板端状态</Text>
            <Text className="workerOrderDetail__kvValue">
              {BOSS_STATUS_LABEL[detail.status] ?? detail.status}
            </Text>
          </View>
        </View>
      </ScrollView>

      <View className="workerOrderDetail__footer">
        <View
          className="workerOrderDetail__secondaryBtn"
          onClick={handleContactService}
          aria-label="联系客服"
        >
          <Text className="workerOrderDetail__secondaryBtnText">联系客服</Text>
        </View>
        {renderPrimaryAction()}
      </View>
    </View>
  );
};

export default WorkerOrderDetailPage;
