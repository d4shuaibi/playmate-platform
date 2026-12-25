import { club, warn } from "../../services/club";
import { View, Text, Image, Textarea } from "@tarojs/components";
import Taro from "@tarojs/taro";
import { useEffect, useState, useRef } from "react";
import {
  fetchMiniOrderDetail,
  fetchProof,
  updateFulfillment,
  type MiniOrder,
  type AvailableWorker
} from "../../services/orders";

function Proof({ id, index }: { id: string; index: number }) {
  const [src, set] = useState("");
  const [expanded, expand] = useState(false);
  const [busy, loading] = useState(false);
  const temporary = useRef("");
  const alive = useRef(true);
  function release() {
    if (!temporary.current) return;
    try {
      Taro.getFileSystemManager().unlinkSync(temporary.current);
    } catch {
      /* 文件已由系统清理 */
    }
    temporary.current = "";
  }
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      release();
    };
  }, []);
  async function open() {
    if (src) {
      release();
      set("");
      expand(false);
      return;
    }
    if (busy) return;
    loading(true);
    try {
      const image = await fetchProof(id, index);
      if (!alive.current) return;
      if (process.env.TARO_ENV === "weapp") {
        // 页面只传文件路径，避免大段 base64 进入视图层。
        const [header, content] = image.split(",");
        const ext = header.match(/^data:image\/(png|jpeg|webp|gif);base64$/)?.[1];
        if (!ext || !content) throw Error("图片格式无效");
        const path = Taro.env.USER_DATA_PATH + "/proof-" + Date.now() + "-" + index + "." + ext;
        Taro.getFileSystemManager().writeFileSync(path, content, "base64");
        temporary.current = path;
        set(path);
      } else set(image);
      expand(true);
    } catch {
      void Taro.showToast({ title: "截图加载失败，请重试", icon: "none" });
    } finally {
      loading(false);
    }
  }
  return (
    <View onClick={() => void open()}>
      <View className="flow-copy">
        {busy ? "加载中…" : (expanded ? "收起" : "查看") + "交付截图 " + (index + 1) + " ›"}
      </View>
      {expanded && <Image mode="widthFix" style={{ width: "100%" }} src={src} />}
    </View>
  );
}

export function Fulfillment({
  order,
  onUpdate
}: {
  order: MiniOrder;
  onUpdate: (o: MiniOrder) => void;
}) {
  const [policy, configure] = useState({ remind: 1, staff: 3, replace: 5 });
  useEffect(() => {
    void club<typeof policy>("timing")
      .then(configure)
      .catch(() => undefined);
  }, []);
  const [reason, change] = useState("");
  const [seconds, tick] = useState(order.waitSeconds ?? 0);
  const [editing, edit] = useState(false);
  const lock = useRef(false);
  const key = useRef("replace-" + Date.now());
  const waiting = order.status === "pendingTake" && order.refundStatus !== "pending";
  useEffect(() => {
    if (!waiting) return;
    const start = Date.now();
    tick(order.waitSeconds ?? 0);
    const timer = setInterval(
      () => tick((order.waitSeconds ?? 0) + Math.floor((Date.now() - start) / 1000)),
      1000
    );
    return () => clearInterval(timer);
  }, [waiting, order.waitSeconds, order.revision]);
  async function submit(action: "dispatch-choice" | "dispute", params: Record<string, unknown>) {
    if (lock.current) return;
    lock.current = true;
    try {
      const next = await updateFulfillment(order.id, action, {
        ...params,
        revision: order.revision
      });
      onUpdate(next);
      edit(false);
      void Taro.showToast({ title: "已提交", icon: "success" });
    } catch (e) {
      void Taro.showToast({
        title: e instanceof Error ? e.message : "请求失败，请重试",
        icon: "none"
      });
    } finally {
      lock.current = false;
    }
  }
  useEffect(() => {
    const event = "worker-choice-" + key.current;
    const choose = (worker?: AvailableWorker) =>
      void submit(
        "dispatch-choice",
        worker ? { mode: "choose", workerId: worker.id } : { mode: "manual" }
      );
    Taro.eventCenter.on(event, choose);
    return () => {
      Taro.eventCenter.off(event, choose);
    };
  }, [order.id, order.revision]);
  return (
    <>
      {waiting && (
        <View className="flow-card">
          <View className="flow-title">
            {order.needsChoice
              ? "请重新选择打手"
              : "已等待 " + Math.floor(seconds / 60) + " 分 " + (seconds % 60) + " 秒"}
          </View>
          {order.paidTime && (
            <View>支付成功 · {new Date(order.paidTime).toLocaleTimeString()}</View>
          )}
          {order.assignedWorkerId && (
            <View>
              已指派 {order.workerName} · {order.assignedAt}
            </View>
          )}
          <View className="flow-copy">
            {order.needsChoice
              ? "原选打手无法接单。您可以重选、转客服或申请退款。"
              : seconds >= policy.replace * 60
                ? "可重选打手、转客服或申请退款。"
                : (seconds >= policy.staff * 60 ? "已进入客服超时队列。" : "") +
                  "等待满 " +
                  policy.replace +
                  " 分钟可重选。"}
          </View>
          {!order.needsChoice && (
            <Text
              onClick={() =>
                void club("urge", { id: order.id })
                  .then(async () => {
                    void Taro.showToast({ title: "已催单" });
                    onUpdate(await fetchMiniOrderDetail(order.id));
                  })
                  .catch(warn)
              }
            >
              催一下 ›
            </Text>
          )}
          {(order.needsChoice || seconds >= policy.replace * 60) && (
            <View className="flow-links">
              <Text
                onClick={() =>
                  void Taro.navigateTo({
                    url:
                      "/pages/worker-picker/index?key=" +
                      key.current +
                      "&productId=" +
                      encodeURIComponent(order.productId)
                  })
                }
              >
                重新选人 ›
              </Text>
              <Text onClick={() => void submit("dispatch-choice", { mode: "manual" })}>
                转客服派单 ›
              </Text>
            </View>
          )}
        </View>
      )}
      {(order.deliveryNote || order.status === "pendingDone") && (
        <View className="flow-card">
          <View className="flow-title">验收与交付</View>
          {order.startedAt && <View>开始服务 · {new Date(order.startedAt).toLocaleString()}</View>}
          {order.submittedAt && (
            <View>提交验收 · {new Date(order.submittedAt).toLocaleString()}</View>
          )}
          {order.startedAt && order.submittedAt && (
            <View>
              服务时长 ·{" "}
              {Math.ceil(
                (order.timer?.elapsed ??
                  Date.parse(order.submittedAt) - Date.parse(order.startedAt)) / 60000
              )}{" "}
              分钟
            </View>
          )}
          <View>{order.deliveryNote || "历史订单暂无凭证，请核实后验收。"}</View>
          {Array.from({ length: order.proofCount ?? 0 }, (_, i) => (
            <Proof key={i} id={order.id} index={i} />
          ))}
          {order.disputeReason ? (
            <>
              <View>验收异议 · {order.disputeReason}</View>
              <View>
                {order.disputeResult
                  ? "客服回复 · " + order.disputeResult
                  : order.status === "pendingDone"
                    ? "异议处理中，暂停结算"
                    : "订单已结束"}
              </View>
            </>
          ) : (
            order.status === "pendingDone" &&
            order.refundStatus !== "pending" && (
              <View>
                <View className="flow-copy" onClick={() => edit(!editing)}>
                  对交付有异议？提交客服处理 ›
                </View>
                {editing && (
                  <>
                    <Textarea
                      className="flow-field multi"
                      maxlength={500}
                      placeholder="说明未完成的约定或其他异议"
                      value={reason}
                      onInput={(e) => change(e.detail.value)}
                    />
                    <View
                      className="flow-action"
                      onClick={() => void submit("dispute", { reason })}
                    >
                      提交异议并暂停结算
                    </View>
                  </>
                )}
              </View>
            )
          )}
        </View>
      )}
    </>
  );
}
