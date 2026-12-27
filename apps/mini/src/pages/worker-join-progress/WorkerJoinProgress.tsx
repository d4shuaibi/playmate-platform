import { View, Text, ScrollView } from "@tarojs/components";
import Taro, { useDidShow, useRouter } from "@tarojs/taro";
import { useEffect, useMemo, useState } from "react";
import "./panel.scss";
import { fetchWorkerJoinProgress } from "../../services";
import { getToken } from "../../utils/session";
import { openRoleHome, redirectToPage } from "../../utils/tab-nav";

type JoinProgressStatus = "submitted" | "reviewing" | "approved" | "rejected";

type JoinProgressStep = {
  key: string;
  title: string;
  subtitle: string;
  timestampText?: string;
  state: "done" | "active" | "todo" | "failed";
  hintText?: string;
};

type JoinProgressDetail = {
  refNo: string;
  status: JoinProgressStatus;
  heroTitle: string;
  heroDesc: string;
  steps: JoinProgressStep[];
  rejectReason?: string;
};

/** 将接口 ISO 时间格式化为展示文案 */
const formatTimelineTimestamp = (iso: string | undefined, label: string): string | undefined => {
  if (!iso) {
    return undefined;
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return undefined;
  }
  const pad = (value: number) => String(value).padStart(2, "0");
  const text = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  return `${label}：${text}`;
};

const buildDetail = (
  status: JoinProgressStatus,
  refNo: string,
  rejectReason?: string,
  createdAt?: string,
  updatedAt?: string
): JoinProgressDetail => {
  const base: JoinProgressDetail = {
    refNo,
    status,
    heroTitle: "入驻进度",
    heroDesc: "审核处理中，请耐心等待",
    steps: [],
    rejectReason
  };

  const submittedStamp = formatTimelineTimestamp(createdAt, "提交时间");

  const stepSubmitted: JoinProgressStep = {
    key: "submitted",
    title: "资料已提交",
    subtitle: "Application Submitted",
    timestampText: submittedStamp ?? undefined,
    state: "done"
  };

  const reviewingStamp =
    status === "reviewing" ? formatTimelineTimestamp(updatedAt, "进度更新") : undefined;

  const stepReviewing: JoinProgressStep = {
    key: "reviewing",
    title: "正在审核",
    subtitle: "Under Review - Active State",
    state: status === "reviewing" ? "active" : status === "submitted" ? "todo" : "done",
    timestampText: reviewingStamp,
    hintText:
      status === "reviewing" ? "平台正在核验你的身份与游戏能力数据，请保持手机畅通。" : undefined
  };

  const finalStamp =
    status === "approved" || status === "rejected"
      ? formatTimelineTimestamp(updatedAt, "结果时间")
      : undefined;

  const stepFinal: JoinProgressStep = {
    key: "final",
    title: "审核结果",
    subtitle: "Final Result",
    state: status === "approved" ? "done" : status === "rejected" ? "failed" : "todo",
    timestampText: finalStamp,
    hintText:
      status === "approved"
        ? "恭喜通过审核，你已获得打手端权限。"
        : status === "rejected"
          ? rejectReason
            ? `很遗憾未通过审核：${rejectReason}`
            : "很遗憾未通过审核，请核对资料后重新提交。"
          : undefined
  };

  const heroDesc =
    status === "approved"
      ? "审核已通过，你可以切换到打手端开始接单"
      : status === "rejected"
        ? "审核未通过，请根据提示修改后重新申请"
        : base.heroDesc;

  return {
    ...base,
    heroDesc,
    steps: [stepSubmitted, stepReviewing, stepFinal]
  };
};

type WorkerJoinProgressPageProps = {
  embedded?: boolean;
  status?: JoinProgressStatus;
  refNo?: string;
  onBack?: () => void;
  onSwitchToWorker?: () => void;
  onResubmit?: () => void;
};

const WorkerJoinProgressPage = ({
  embedded = false,
  status,
  refNo: refNoProp,
  onBack,
  onSwitchToWorker,
  onResubmit
}: WorkerJoinProgressPageProps) => {
  const router = useRouter();
  const statusFromRoute = embedded
    ? (status ?? "reviewing")
    : ((router.params.status as JoinProgressStatus | undefined) ?? "reviewing");
  const refNoFromRoute = embedded ? String(refNoProp ?? "") : String(router.params.ref ?? "");
  const [runtimeStatus, setRuntimeStatus] = useState<JoinProgressStatus>(statusFromRoute);
  const [refNo, setRefNo] = useState<string>(refNoFromRoute);
  const [rejectReason, setRejectReason] = useState<string | undefined>(undefined);
  const [createdAt, setCreatedAt] = useState<string | undefined>(undefined);
  const [updatedAt, setUpdatedAt] = useState<string | undefined>(undefined);

  const detail = useMemo(
    () => buildDetail(runtimeStatus, refNo || "—", rejectReason, createdAt, updatedAt),
    [runtimeStatus, refNo, rejectReason, createdAt, updatedAt]
  );

  const handleLoad = () => {
    if (!getToken()) return;
    void (async () => {
      try {
        const data = await fetchWorkerJoinProgress();
        if (!data) return;
        setRuntimeStatus(data.status);
        setRefNo(data.refNo);
        setRejectReason(data.rejectReason);
        setCreatedAt(data.createdAt);
        setUpdatedAt(data.updatedAt);
      } catch (error) {
        void Taro.showToast({
          title: error instanceof Error ? error.message : "加载进度失败",
          icon: "none"
        });
      }
    })();
  };

  useDidShow(() => {
    if (!embedded) handleLoad();
  });

  useEffect(() => {
    if (embedded) handleLoad();
  }, [embedded]);

  const handleGoBack = () => {
    if (embedded) {
      onBack?.();
      return;
    }
    const pages = Taro.getCurrentPages();
    if (pages.length > 1) {
      void Taro.navigateBack();
      return;
    }
    void Taro.switchTab({ url: "/pages/me/index" });
  };

  const handlePrimaryAction = () => {
    if (detail.status === "approved") {
      if (onSwitchToWorker) {
        onSwitchToWorker();
        return;
      }
      void (async () => {
        try {
          await openRoleHome("worker");
        } catch (error) {
          void Taro.showToast({
            title: error instanceof Error ? error.message : "切换失败，请重试",
            icon: "none"
          });
        }
      })();
      return;
    }
    if (detail.status === "rejected") {
      if (embedded) {
        onResubmit?.();
        return;
      }
      void redirectToPage("/pages/worker-join/index");
      return;
    }
    void Taro.showToast({ title: "审核处理中，请耐心等待", icon: "none" });
  };

  const primaryText =
    detail.status === "approved"
      ? "切换到打手端"
      : detail.status === "rejected"
        ? "重新提交资料"
        : "我知道了";

  return (
    <View className={`workerJoinProgress ${embedded ? "workerJoinProgress--embedded" : ""}`}>
      <View className="workerJoinProgress__topBar">
        <View className="workerJoinProgress__topLeft">
          <View
            className="workerJoinProgress__iconBtn"
            onClick={handleGoBack}
            aria-label="返回上一页"
          >
            <Text className="workerJoinProgress__iconText">←</Text>
          </View>
          <Text className="workerJoinProgress__topTitle">入驻进度</Text>
        </View>
        <View className="workerJoinProgress__topRight">
          <Text className="workerJoinProgress__topGhost"> </Text>
        </View>
      </View>

      <ScrollView className="workerJoinProgress__scroll" scrollY enhanced showScrollbar={false}>
        <View
          className="workerJoinProgress__heroCard"
          onClick={handleLoad}
          aria-label="刷新审核进度"
        >
          <View className="workerJoinProgress__heroIconGhost">
            <Text className="workerJoinProgress__heroIconText">⎈</Text>
          </View>
          <View className="workerJoinProgress__heroAccent" />
          <Text className="workerJoinProgress__heroTitle">{detail.heroTitle}</Text>
          <Text className="workerJoinProgress__heroDesc">{detail.heroDesc}</Text>
        </View>

        <View className="workerJoinProgress__timelineCard">
          <View className="workerJoinProgress__timelineHeader">
            <Text className="workerJoinProgress__timelineLabel">Status Timeline</Text>
            <View className="workerJoinProgress__refChip">
              <Text className="workerJoinProgress__refChipText">REF: {detail.refNo}</Text>
            </View>
          </View>

          <View className="workerJoinProgress__timeline">
            {detail.steps.map((step, idx) => {
              const next = detail.steps[idx + 1];
              const connectorDone = step.state === "done" && !!next && next.state !== "todo";
              return (
                <View
                  key={step.key}
                  className={`workerJoinProgress__step ${idx === detail.steps.length - 1 ? "" : "workerJoinProgress__step--spaced"}`}
                >
                  <View className="workerJoinProgress__stepRail">
                    <View
                      className={`workerJoinProgress__stepIcon ${
                        step.state === "done"
                          ? "workerJoinProgress__stepIcon--done"
                          : step.state === "active"
                            ? "workerJoinProgress__stepIcon--active"
                            : step.state === "failed"
                              ? "workerJoinProgress__stepIcon--failed"
                              : "workerJoinProgress__stepIcon--todo"
                      }`}
                      aria-label={`${step.title}状态`}
                    >
                      <Text className="workerJoinProgress__stepIconText">
                        {step.state === "done"
                          ? "✓"
                          : step.state === "active"
                            ? "↻"
                            : step.state === "failed"
                              ? "!"
                              : "○"}
                      </Text>
                    </View>
                    {next ? (
                      <View
                        className={`workerJoinProgress__stepConnector ${
                          connectorDone ? "workerJoinProgress__stepConnector--done" : ""
                        }`}
                      />
                    ) : null}
                  </View>

                  <View className="workerJoinProgress__stepMain">
                    <Text
                      className={`workerJoinProgress__stepTitle ${
                        step.state === "active"
                          ? "workerJoinProgress__stepTitle--active"
                          : step.state === "todo"
                            ? "workerJoinProgress__stepTitle--todo"
                            : step.state === "failed"
                              ? "workerJoinProgress__stepTitle--failed"
                              : ""
                      }`}
                    >
                      {step.title}
                    </Text>
                    <Text className="workerJoinProgress__stepSub">{step.subtitle}</Text>

                    {step.timestampText ? (
                      <View className="workerJoinProgress__timestampChip">
                        <Text className="workerJoinProgress__timestampText">
                          {step.timestampText}
                        </Text>
                      </View>
                    ) : null}

                    {step.hintText ? (
                      <View className="workerJoinProgress__hintBox">
                        <Text className="workerJoinProgress__hintText">{step.hintText}</Text>
                      </View>
                    ) : null}
                  </View>
                </View>
              );
            })}
          </View>

          <View className="workerJoinProgress__bgGlow" />
        </View>
      </ScrollView>

      <View className="workerJoinProgress__footer">
        <View
          className="workerJoinProgress__primaryBtn"
          onClick={handlePrimaryAction}
          aria-label={primaryText}
        >
          <Text className="workerJoinProgress__primaryBtnText">{primaryText}</Text>
        </View>
      </View>
    </View>
  );
};

export default WorkerJoinProgressPage;
