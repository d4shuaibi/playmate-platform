import { DeskDetail } from "../Desk";
import { Select as Choice } from "antd";
import { CheckComplaint, TimingLog } from "../Operations";
import { clubRequest } from "../../services/order/api";
import { useState as useNotes } from "react";
function History({ id }: { id: string }) {
  const [notes, setNotes] = useNotes<string[]>([]);
  return (
    <div>
      <button
        type="button"
        onClick={() =>
          void clubRequest<{ createdAt: string; body: string; author: string; workerId: string }[]>(
            "notes?id=" + encodeURIComponent(id)
          )
            .then((rows) =>
              setNotes(
                rows.length
                  ? rows.map(
                      (m) =>
                        new Date(m.createdAt).toLocaleString() +
                        " " +
                        (m.author === m.workerId ? "打手" : "老板") +
                        " · " +
                        m.body
                    )
                  : ["暂无留言"]
              )
            )
            .catch(() => setNotes(["读取失败，请重试"]))
        }
      >
        查看服务留言
      </button>
      {notes.map((n, i) => (
        <p key={i}>{n}</p>
      ))}
    </div>
  );
}
import { orderEvidence, settleDispute } from "../../services/order/api";
import { ArrowLeftOutlined } from "@ant-design/icons";
import {
  Button,
  Card,
  Descriptions,
  Image,
  Input,
  Popconfirm,
  Space,
  Spin,
  Tag,
  Typography,
  message
} from "antd";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { getAdminAuthSession } from "../../services/auth/session";
import {
  postRefundDecision,
  resolveComplaint,
  requestCancelOrder,
  requestOrderDetail
} from "../../services/order/api";
import {
  refundLabel,
  type Order,
  type OrderStatus,
  type RefundStatus
} from "../../services/order/types";

const statusLabelMap: Record<OrderStatus, string> = {
  pendingPay: "待付款",
  pendingTake: "待接单",
  serving: "服务中",
  pendingDone: "待结单",
  done: "已完成",
  cancelled: "已取消"
};

const statusColorMap: Record<OrderStatus, string> = {
  pendingPay: "processing",
  pendingTake: "default",
  serving: "success",
  pendingDone: "warning",
  done: "success",
  cancelled: "default"
};

const refundStatusLabelMap: Record<RefundStatus, string> = {
  none: "无",
  pending: "退款待处理",
  approved: "已退款",
  rejected: "已驳回"
};

const refundStatusColorMap: Record<RefundStatus, string> = {
  none: "default",
  pending: "warning",
  approved: "error",
  rejected: "default"
};

export const OrderDetailPage = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const session = getAdminAuthSession();
  const accessToken = session?.accessToken ?? "";
  const [loading, setLoading] = useState(true);
  const [reply, setReply] = useState(""),
    [saving, setSaving] = useState(false);
  const [result, setResult] = useState("");
  const [proofs, setProofs] = useState<string[]>([]);
  const [detail, setDetail] = useState<Order | null>(null);
  const [responsibility, blame] = useState(""),
    [reason, describe] = useState(""),
    [suggest, recommend] = useState("");
  const [refundSubmitting, setRefundSubmitting] = useState(false);
  const [cancelSubmitting, setCancelSubmitting] = useState(false);

  const handleGoBack = () => {
    if (
      (history.state as { usr?: { desk?: boolean; list?: boolean } })?.usr?.desk ||
      (history.state as { usr?: { list?: boolean } })?.usr?.list
    )
      void navigate(-1);
    else void navigate("/order-management");
  };

  const handleCancelOrder = async () => {
    if (!detail || !accessToken) return;
    setCancelSubmitting(true);
    try {
      const updated = await requestCancelOrder(accessToken, detail.id);
      setDetail(updated);
      message.success("订单已取消");
    } catch (error) {
      message.error(error instanceof Error ? error.message : "取消订单失败");
    } finally {
      setCancelSubmitting(false);
    }
  };

  const handleRefundDecision = async (decision: "approve" | "reject" | "query" | "retry") => {
    if (!detail || !accessToken) return;
    setRefundSubmitting(true);
    try {
      const updated = await postRefundDecision(accessToken, detail.id, decision);
      setDetail(updated);
      if (updated.refundStatus === "pending") message.warning(refundLabel(updated));
      else message.success(updated.refundStatus === "approved" ? "已退款" : "已驳回退款申请");
    } catch (error) {
      message.error(error instanceof Error ? error.message : "操作失败");
      loadDetail();
    } finally {
      setRefundSubmitting(false);
    }
  };

  const loadDetail = useCallback(() => {
    if (!id?.trim()) {
      message.error("无效的订单 ID");
      void navigate("/order-management");
      return;
    }
    if (!accessToken) return;
    setLoading(true);
    void (async () => {
      try {
        const data = await requestOrderDetail(accessToken, id.trim());
        setDetail(data);
      } catch (error) {
        message.error(error instanceof Error ? error.message : "加载订单详情失败");
        void navigate("/order-management");
      } finally {
        setLoading(false);
      }
    })();
  }, [accessToken, id, navigate]);

  useEffect(() => {
    loadDetail();
  }, [loadDetail]);

  useEffect(() => {
    setProofs([]);
    setResult("");
  }, [id]);
  useEffect(() => {
    if (!detail || !accessToken || saving || loading) return;
    let stopped = false;
    const timer = setTimeout(async () => {
      try {
        const next = await requestOrderDetail(accessToken, detail.id);
        if (!stopped) setDetail(next);
      } catch {
        if (!stopped) message.warning("状态更新失败，请刷新");
      }
    }, 15000);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [detail, accessToken, saving, loading]);
  const progressText = useMemo(() => {
    if (!detail) return "";
    return detail.progress.map((step) => `${step.done ? "✓" : "○"} ${step.label}`).join("  ");
  }, [detail]);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <Typography.Title level={3} className="!mb-1">
            订单详情
          </Typography.Title>
          <Typography.Paragraph className="!mb-0 !text-slate-500">
            查看订单进度、交付内容与支付信息
          </Typography.Paragraph>
        </div>
        <Button icon={<ArrowLeftOutlined />} onClick={handleGoBack}>
          返回列表
        </Button>
      </div>

      <Card className="rounded-2xl border-0 shadow-sm" bodyStyle={{ padding: 24 }}>
        <Spin spinning={loading}>
          {" "}
          {detail && detail.id === id && <DeskDetail key={detail.id} o={detail} />}
          {detail ? (
            <div className="space-y-6">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <Typography.Title level={4} className="!mb-1">
                    {detail.serviceTitle}
                  </Typography.Title>
                  <Typography.Text className="text-slate-500">{detail.orderNo}</Typography.Text>
                  {detail.appointment && (
                    <div>预约 {new Date(detail.appointment).toLocaleString()}</div>
                  )}
                  {!!detail.timer?.duration && (
                    <>
                      <div>
                        约定 {detail.timer.duration} 分钟 · 有效{" "}
                        {Math.floor(detail.timer.elapsed / 60000)} 分钟 ·{" "}
                        {detail.timer.paused
                          ? "暂停中"
                          : "累计暂停 " + Math.floor(detail.timer.pause / 1000) + " 秒"}
                      </div>
                      <TimingLog key={detail.id} id={detail.id} />
                    </>
                  )}
                  <History key={detail.id} id={detail.id} />
                </div>
                <Space>
                  {detail.refundReason && <Tag>退款原因 · {detail.refundReason}</Tag>}
                  {detail.refundStatus !== "none" ? (
                    <Tag color={refundStatusColorMap[detail.refundStatus]}>
                      {detail.refundProcessing
                        ? refundLabel(detail)
                        : refundStatusLabelMap[detail.refundStatus]}
                    </Tag>
                  ) : null}
                  {detail.refundStatus !== "pending" && detail.refundStatus !== "approved" && (
                    <Tag color={statusColorMap[detail.status]}>
                      {detail.status === "pendingTake" && detail.needsChoice
                        ? "待老板重选"
                        : detail.status === "pendingTake" && !detail.assignedWorkerId
                          ? "待分配"
                          : detail.status === "serving" && !detail.startedAt
                            ? "待开始"
                            : statusLabelMap[detail.status]}
                    </Tag>
                  )}
                  {session?.profile.permissions.includes("order.write") &&
                  detail.status === "pendingPay" ? (
                    <Popconfirm
                      title="确认取消该订单？"
                      description="取消后订单将变为已取消状态，且无法恢复。"
                      okText="确认取消"
                      cancelText="再想想"
                      onConfirm={() => void handleCancelOrder()}
                    >
                      <Button danger loading={cancelSubmitting}>
                        取消订单
                      </Button>
                    </Popconfirm>
                  ) : null}
                </Space>
              </div>

              {detail.changeRequest && (
                <Card title="服务变更">
                  {detail.changeRequest.text} · 延长 {detail.changeRequest.extra} 分钟 ·{" "}
                  {detail.changeRequest.state === "agree"
                    ? "已确认"
                    : detail.changeRequest.state === "pending"
                      ? "待确认"
                      : "未生效"}
                </Card>
              )}
              {detail.assessment && (
                <Card title="客服核实结果">
                  {detail.assessment.responsibility} · {detail.assessment.suggest} ·{" "}
                  {detail.assessment.reason}
                </Card>
              )}
              {detail.refundStatus === "pending" &&
                !detail.refundProcessing &&
                session?.profile.permissions.includes("worker.audit") && (
                  <Card title="退款责任核实">
                    <p>
                      申请原因 · {detail.refundReason} · 约定 · {detail.rules} · 记录服务{" "}
                      {Math.floor((detail.timer?.elapsed || 0) / 60000)} 分钟
                    </p>
                    <p>
                      请对照原始约定、临时要求、聊天和交付凭证。时长只用于核实，金额不按时间拆分。核实意见会告知双方。
                    </p>
                    <Space wrap>
                      <Choice
                        style={{ width: 150 }}
                        placeholder="责任归属"
                        options={["老板", "打手", "平台", "游戏异常", "双方协商"].map((value) => ({
                          value
                        }))}
                        onChange={blame}
                      />
                      <Choice
                        style={{ width: 230 }}
                        placeholder="建议处理"
                        options={["全额退款", "驳回并协商继续履约"].map((value) => ({ value }))}
                        onChange={recommend}
                      />
                    </Space>
                    <Input.TextArea
                      maxLength={500}
                      value={reason}
                      onChange={(e) => describe(e.target.value)}
                      placeholder="记录双方诉求、证据与判断理由"
                    />
                    <Button
                      disabled={!reason.trim() || !suggest || !responsibility}
                      onClick={() =>
                        void clubRequest("assess", {
                          id: detail.id,
                          revision: detail.revision,
                          reason,
                          responsibility,
                          suggest
                        })
                          .then(() => {
                            message.success("已提交核实意见");
                            loadDetail();
                          })
                          .catch((e: Error) => message.error(e.message))
                      }
                    >
                      提交核实意见
                    </Button>
                  </Card>
                )}
              {session?.profile.permissions.includes("order.write") &&
              (!detail.startedAt || detail.assessment || detail.refundProcessing) &&
              detail.refundStatus === "pending" ? (
                <Card
                  className="rounded-2xl border border-amber-200 bg-amber-50"
                  bodyStyle={{ padding: 16 }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <Typography.Text className="text-amber-700">
                      {detail.refundProcessing
                        ? detail.refundPhase === "insufficient"
                          ? "微信商户余额不足，请财务补足后按原单重试。"
                          : "请核对原退款单，微信确认成功前订单和关联收益保持冻结。"
                        : "用户已申请退款，微信确认退款成功后取消订单。"}
                      {detail.refundProcessing && (
                        <div>
                          退款单 {detail.refundNo} · {Number(detail.paidAmount).toFixed(2)} 元{" "}
                          {detail.refundError && " · " + detail.refundError}
                          <div>
                            {detail.refundNextAt
                              ? "下次自动核对 " +
                                new Date(detail.refundNextAt).toLocaleString("zh-CN", {
                                  timeZone: "Asia/Shanghai"
                                }) +
                                "（北京时间）"
                              : "已暂停自动处理，请人工核对"}
                          </div>
                        </div>
                      )}
                    </Typography.Text>
                    <Space wrap>
                      {detail.refundProcessing && (
                        <Button
                          loading={refundSubmitting}
                          onClick={() => void handleRefundDecision("query")}
                        >
                          查询退款状态
                        </Button>
                      )}
                      {(!detail.refundProcessing ||
                        (!detail.refundAccepted &&
                          ["insufficient", "missing", "unknown"].includes(
                            detail.refundPhase ?? ""
                          ))) && (
                        <Popconfirm
                          title={detail.refundProcessing ? "按原单重新退款？" : "通过退款？"}
                          description="确认后将尝试原路退款，请先核对金额及商户余额。"
                          okText="确认退款"
                          cancelText="取消"
                          onConfirm={() =>
                            void handleRefundDecision(detail.refundProcessing ? "retry" : "approve")
                          }
                        >
                          <Button type="primary" danger loading={refundSubmitting}>
                            {detail.refundProcessing ? "重新退款" : "通过退款"}
                          </Button>
                        </Popconfirm>
                      )}
                      <Popconfirm
                        title="确认驳回本次退款申请？"
                        description="请确认已核对双方凭证，并已告知老板处理依据。"
                        disabled={detail.refundProcessing}
                        onConfirm={() => void handleRefundDecision("reject")}
                      >
                        <Button disabled={detail.refundProcessing} loading={refundSubmitting}>
                          驳回
                        </Button>
                      </Popconfirm>
                    </Space>
                  </div>
                </Card>
              ) : null}

              <div className="grid grid-cols-1 gap-6 lg:grid-cols-[220px_1fr]">
                <div>
                  <Image
                    src={detail.coverImage}
                    alt={detail.serviceTitle}
                    className="rounded-xl"
                    width={220}
                    height={160}
                    style={{ objectFit: "cover" }}
                  />
                </div>
                <div className="space-y-3">
                  <Descriptions bordered size="middle" column={1}>
                    <Descriptions.Item label="履约信息">
                      {detail.gameId || "未填写"} · {detail.region} · {detail.note || "无备注"}
                    </Descriptions.Item>
                    {detail.status === "pendingTake" && (
                      <Descriptions.Item label="接单等待">
                        {Math.floor((detail.waitSeconds ?? 0) / 60)} 分钟 ·{" "}
                        {detail.allowReplacement ? "可由客服派单" : "换人需老板重选"}
                      </Descriptions.Item>
                    )}
                    {detail.deliveryNote && (
                      <Descriptions.Item label="交付凭证">
                        <div>{detail.deliveryNote}</div>
                        <div>
                          {detail.startedAt && new Date(detail.startedAt).toLocaleString()} 至{" "}
                          {detail.submittedAt && new Date(detail.submittedAt).toLocaleString()}
                        </div>
                        {proofs.length ? (
                          <Image.PreviewGroup>
                            {proofs.map((src, i) => (
                              <Image key={i} width={120} src={src} />
                            ))}
                          </Image.PreviewGroup>
                        ) : (
                          <Button
                            onClick={() =>
                              void Promise.all(
                                Array.from({ length: detail.proofCount ?? 0 }, (_, i) =>
                                  orderEvidence(accessToken, detail.id, i)
                                )
                              )
                                .then(setProofs)
                                .catch(() => message.error("凭证加载失败，请重试"))
                            }
                          >
                            查看 {detail.proofCount} 张截图
                          </Button>
                        )}
                      </Descriptions.Item>
                    )}
                    {detail.disputeReason && (
                      <Descriptions.Item label="验收异议">
                        <div>{detail.disputeReason}</div>
                        {detail.disputeResult ||
                          (detail.status === "pendingDone" &&
                            detail.refundStatus !== "pending" &&
                            session?.profile.permissions.includes("order.dispatch") && (
                              <>
                                <Input.TextArea
                                  value={result}
                                  onChange={(e) => setResult(e.target.value)}
                                  maxLength={500}
                                  placeholder="核实交付后说明处理结果，仍需老板确认才会结算"
                                />
                                <Button
                                  loading={saving}
                                  disabled={!result.trim()}
                                  onClick={() => {
                                    setSaving(true);
                                    void settleDispute(accessToken, detail.id, result)
                                      .then(setDetail)
                                      .catch(() => message.error("提交失败，请刷新核对"))
                                      .finally(() => setSaving(false));
                                  }}
                                >
                                  回复并交还老板验收
                                </Button>
                              </>
                            ))}
                      </Descriptions.Item>
                    )}
                    <Descriptions.Item label="下单规则">
                      <div style={{ whiteSpace: "pre-wrap" }}>{detail.rules || "无历史快照"}</div>
                    </Descriptions.Item>
                    <Descriptions.Item label="下单选择">
                      {detail.preferredWorkerName
                        ? "老板自选 · " + detail.preferredWorkerName
                        : "客服派单"}
                    </Descriptions.Item>
                    <Descriptions.Item label="派单记录">
                      <div style={{ whiteSpace: "pre-wrap" }}>
                        {detail.dispatchLog || detail.assignedWorkerId || "未派单"}
                      </div>
                    </Descriptions.Item>
                    <Descriptions.Item label="评价">
                      {detail.rating ? detail.rating + " 星 · " + detail.review : "暂无"}
                    </Descriptions.Item>
                    {detail.complaint && (
                      <Descriptions.Item label="投诉">
                        {detail.complaint}
                        {session?.profile.permissions.includes("order.write") && (
                          <CheckComplaint
                            key={detail.id}
                            id={detail.id}
                            result={detail.complaintConfirmed}
                          />
                        )}
                        <div>
                          {detail.resolution || (
                            <>
                              <Input.TextArea
                                placeholder="填写反馈给老板的处理结果"
                                maxLength={500}
                                showCount
                                value={reply}
                                onChange={(e) => setReply(e.target.value)}
                              />
                              <Button
                                className="mt-3"
                                loading={saving}
                                disabled={!reply.trim()}
                                onClick={() => {
                                  setSaving(true);
                                  void resolveComplaint(accessToken, detail.id, reply.trim())
                                    .then((updated) => {
                                      setDetail(updated);
                                      setReply("");
                                      message.success("已回复并办结");
                                    })
                                    .catch(() => message.error("提交失败，请刷新后重试"))
                                    .finally(() => setSaving(false));
                                }}
                              >
                                回复并办结
                              </Button>
                            </>
                          )}
                        </div>
                      </Descriptions.Item>
                    )}
                    {detail.gamePlatform && (
                      <Descriptions.Item label="商品分类">
                        {detail.gamePlatform === "pc" ? "端游" : "手游"} / {detail.gameName} /{" "}
                        {detail.categoryName}
                      </Descriptions.Item>
                    )}
                    <Descriptions.Item label="套餐">{detail.packageTag}</Descriptions.Item>
                    <Descriptions.Item label="数量">{detail.quantityText}</Descriptions.Item>
                    {!!detail.discountFen && (
                      <Descriptions.Item label="平台优惠">
                        原价 ¥{(detail.amount + detail.discountFen / 100).toFixed(2)} · 优惠 ¥
                        {(detail.discountFen / 100).toFixed(2)}
                      </Descriptions.Item>
                    )}
                    <Descriptions.Item label="订单金额">{`¥${detail.amount.toFixed(2)}`}</Descriptions.Item>
                    <Descriptions.Item label="实付金额">{`¥${detail.paidAmount.toFixed(2)}`}</Descriptions.Item>
                    <Descriptions.Item label="支付方式">{detail.payMethod}</Descriptions.Item>
                    <Descriptions.Item label="退款状态">
                      {detail.refundProcessing
                        ? refundLabel(detail)
                        : refundStatusLabelMap[detail.refundStatus]}
                    </Descriptions.Item>
                    <Descriptions.Item label="下单时间">{detail.createdAt}</Descriptions.Item>
                    <Descriptions.Item label="创建人">
                      {detail.creatorName
                        ? `${detail.creatorName}（${detail.createdBy}）`
                        : detail.createdBy}
                    </Descriptions.Item>
                    <Descriptions.Item label="进度">{progressText || "-"}</Descriptions.Item>
                  </Descriptions>
                </div>
              </div>

              <Card className="rounded-2xl border-0 bg-slate-50" bodyStyle={{ padding: 16 }}>
                <Typography.Text className="mb-2 block font-medium">预期结果交付</Typography.Text>
                <div className="space-y-2">
                  {detail.deliveries.length > 0 ? (
                    detail.deliveries.map((item) => (
                      <div key={item.id} className="flex items-start gap-2">
                        <span className={item.done ? "text-emerald-600" : "text-slate-400"}>
                          {item.done ? "✓" : "○"}
                        </span>
                        <span className="text-sm text-slate-700">{item.text}</span>
                      </div>
                    ))
                  ) : (
                    <Typography.Text className="text-slate-500">暂无交付项</Typography.Text>
                  )}
                </div>
              </Card>
            </div>
          ) : null}
        </Spin>
      </Card>
    </div>
  );
};
