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
  requestApproveRefund,
  resolveComplaint,
  requestCancelOrder,
  requestOrderDetail,
  requestRejectRefund
} from "../../services/order/api";
import { type Order, type OrderStatus, type RefundStatus } from "../../services/order/types";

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
  const [detail, setDetail] = useState<Order | null>(null);
  const [refundSubmitting, setRefundSubmitting] = useState(false);
  const [cancelSubmitting, setCancelSubmitting] = useState(false);

  const handleGoBack = () => {
    void navigate("/order-management");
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

  const handleRefundDecision = async (decision: "approve" | "reject") => {
    if (!detail || !accessToken) return;
    setRefundSubmitting(true);
    try {
      const action = decision === "approve" ? requestApproveRefund : requestRejectRefund;
      const updated = await action(accessToken, detail.id);
      setDetail(updated);
      message.success(
        decision === "reject"
          ? "已驳回退款申请"
          : updated.refundStatus === "approved"
            ? "已退款"
            : "退款处理中，请稍后核对"
      );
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
          返回订单管理
        </Button>
      </div>

      <Card className="rounded-2xl border-0 shadow-sm" bodyStyle={{ padding: 24 }}>
        <Spin spinning={loading}>
          {detail ? (
            <div className="space-y-6">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <Typography.Title level={4} className="!mb-1">
                    {detail.serviceTitle}
                  </Typography.Title>
                  <Typography.Text className="text-slate-500">{detail.orderNo}</Typography.Text>
                </div>
                <Space>
                  {detail.refundStatus !== "none" ? (
                    <Tag color={refundStatusColorMap[detail.refundStatus]}>
                      {detail.refundProcessing
                        ? "退款处理中"
                        : refundStatusLabelMap[detail.refundStatus]}
                    </Tag>
                  ) : null}
                  {detail.refundStatus !== "pending" && detail.refundStatus !== "approved" && (
                    <Tag color={statusColorMap[detail.status]}>
                      {detail.status === "pendingTake" && !detail.assignedWorkerId
                        ? "待分配"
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

              {session?.profile.permissions.includes("order.write") &&
              detail.refundStatus === "pending" ? (
                <Card
                  className="rounded-2xl border border-amber-200 bg-amber-50"
                  bodyStyle={{ padding: 16 }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <Typography.Text className="text-amber-700">
                      {detail.refundProcessing
                        ? "退款已发起，等待微信确认。结果不明时请核对原单。"
                        : "用户已申请退款，微信确认退款成功后取消订单。"}
                    </Typography.Text>
                    <Space>
                      <Popconfirm
                        title={detail.refundProcessing ? "核对原退款单" : "通过退款"}
                        description="将查询或提交原单退款，确认继续？"
                        okText="确认通过"
                        cancelText="取消"
                        onConfirm={() => void handleRefundDecision("approve")}
                      >
                        <Button type="primary" danger loading={refundSubmitting}>
                          {detail.refundProcessing ? "核对退款" : "通过退款"}
                        </Button>
                      </Popconfirm>
                      <Button
                        disabled={detail.refundProcessing}
                        onClick={() => void handleRefundDecision("reject")}
                        loading={refundSubmitting}
                      >
                        驳回
                      </Button>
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
                    <Descriptions.Item label="下单规则">
                      <div style={{ whiteSpace: "pre-wrap" }}>{detail.rules || "无历史快照"}</div>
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
                    <Descriptions.Item label="套餐">{detail.packageTag}</Descriptions.Item>
                    <Descriptions.Item label="数量">{detail.quantityText}</Descriptions.Item>
                    <Descriptions.Item label="订单金额">{`¥${detail.amount.toFixed(2)}`}</Descriptions.Item>
                    <Descriptions.Item label="实付金额">{`¥${detail.paidAmount.toFixed(2)}`}</Descriptions.Item>
                    <Descriptions.Item label="支付方式">{detail.payMethod}</Descriptions.Item>
                    <Descriptions.Item label="退款状态">
                      {detail.refundProcessing
                        ? "退款处理中"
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
