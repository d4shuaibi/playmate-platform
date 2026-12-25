import { ReloadOutlined } from "@ant-design/icons";
import {
  Button,
  Card,
  Form,
  Input,
  Modal,
  Popconfirm,
  Select,
  Table,
  Tag,
  Typography,
  message
} from "antd";
import { type ColumnsType } from "antd/es/table";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { getAdminAuthSession } from "../../services/auth/session";
import {
  requestAssignOrder,
  requestCancelOrder,
  requestOrders,
  requestUnassignOrder
} from "../../services/order/api";
import { refundLabel, type Order, type OrderStatus } from "../../services/order/types";
import { requestDispatchWorkers, type DispatchWorker } from "../../services/order/api";

type StatusFilter =
  | "waiting"
  | "disputes"
  | "unassigned"
  | "refunds"
  | "complaints"
  | "all"
  | OrderStatus;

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

export const OrderManagementPage = () => {
  const session = getAdminAuthSession();
  const accessToken = session?.accessToken ?? "";
  const navigate = useNavigate();
  const [keyword, setKeyword] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [total, setTotal] = useState(0),
    [page, setPage] = useState(1);
  const [rows, setRows] = useState<Order[]>([]);
  const [loading, setLoading] = useState(false);
  const [workers, setWorkers] = useState<DispatchWorker[]>([]);
  const [assignTarget, setAssignTarget] = useState<Order | null>(null);
  const [selectedWorkerId, setSelectedWorkerId] = useState<string>("");
  const [assigning, setAssigning] = useState(false);

  const workerNameByUserId = useMemo(() => {
    const map = new Map<string, string>();
    for (const w of workers)
      map.set(w.userId, [w.workerNickname, w.workerCode, w.realName].filter(Boolean).join(" · "));
    return map;
  }, [workers]);

  const currentQuery = useMemo(() => {
    return {
      keyword: keyword.trim(),
      ...(statusFilter === "waiting" ||
      statusFilter === "disputes" ||
      statusFilter === "unassigned" ||
      statusFilter === "complaints" ||
      statusFilter === "refunds"
        ? { queue: statusFilter }
        : { status: statusFilter === "all" ? undefined : statusFilter })
    };
  }, [keyword, statusFilter]);

  const loadOrders = useCallback(
    (filters?: { queue?: string; keyword?: string; status?: OrderStatus }, nextPage = 1) => {
      if (!accessToken) return;
      setLoading(true);
      void (async () => {
        try {
          const data = await requestOrders(accessToken, {
            ...filters,
            page: nextPage,
            pageSize: 10
          });
          setPage(nextPage);
          setTotal(data.total);
          setRows(data.items);
        } catch (error) {
          message.error(error instanceof Error ? error.message : "加载订单列表失败");
        } finally {
          setLoading(false);
        }
      })();
    },
    [accessToken]
  );

  const loadWorkers = useCallback(() => {
    if (!accessToken) return;
    void (async () => {
      try {
        setWorkers(await requestDispatchWorkers(accessToken));
      } catch (error) {
        message.error(error instanceof Error ? error.message : "加载打手列表失败");
      }
    })();
  }, [accessToken]);

  useEffect(() => {
    loadOrders();
    loadWorkers();
  }, [loadOrders, loadWorkers]);

  useEffect(() => {
    if (loading || !accessToken || assignTarget) return;
    let stopped = false;
    const timer = setInterval(async () => {
      if (document.hidden) return;
      try {
        const data = await requestOrders(accessToken, { ...currentQuery, page, pageSize: 10 });
        if (!stopped) {
          setRows(data.items);
          setTotal(data.total);
        }
      } catch {
        if (!stopped) message.warning("自动刷新失败，请手动刷新");
      }
    }, 15000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [currentQuery, page, accessToken, loading, assignTarget]);
  const handleRefresh = () => {
    loadOrders(currentQuery);
    loadWorkers();
    message.success("已刷新");
  };

  const handleSearch = () => {
    loadOrders(currentQuery);
  };

  const handleResetSearch = () => {
    setKeyword("");
    setStatusFilter("all");
    loadOrders();
  };

  const handleViewDetail = (row: Order) => {
    void navigate(`/order-management/detail/${encodeURIComponent(row.id)}`);
  };

  const handleOpenAssign = (row: Order) => {
    loadWorkers();
    setAssignTarget(row);
    setSelectedWorkerId("");
  };

  const handleCloseAssign = () => {
    setAssignTarget(null);
    setSelectedWorkerId("");
  };

  const handleConfirmAssign = () => {
    if (!assignTarget || !selectedWorkerId) {
      message.warning("请选择要指派的打手");
      return;
    }
    setAssigning(true);
    void (async () => {
      try {
        await requestAssignOrder(
          accessToken,
          assignTarget.id,
          selectedWorkerId,
          assignTarget.revision
        );
        message.success("指派成功");
        handleCloseAssign();
        loadOrders(currentQuery);
      } catch (error) {
        message.error(error instanceof Error ? error.message : "指派失败");
      } finally {
        setAssigning(false);
      }
    })();
  };

  const handleUnassign = (row: Order) => {
    void (async () => {
      try {
        await requestUnassignOrder(accessToken, row.id, row.revision);
        message.success("已撤销指派");
        loadOrders(currentQuery);
      } catch (error) {
        message.error(error instanceof Error ? error.message : "撤销指派失败");
      }
    })();
  };

  const handleCancelOrder = (row: Order) => {
    void (async () => {
      try {
        await requestCancelOrder(accessToken, row.id);
        message.success("订单已取消");
        loadOrders(currentQuery);
      } catch (error) {
        message.error(error instanceof Error ? error.message : "取消订单失败");
      }
    })();
  };

  const columns: ColumnsType<Order> = [
    {
      title: "订单号",
      dataIndex: "orderNo",
      key: "orderNo",
      width: 170,
      render: (_, row) => (
        <div>
          <p className="text-sm font-semibold">{row.orderNo}</p>
          <p className="text-[10px] text-slate-500">{row.packageTag}</p>
        </div>
      )
    },
    {
      title: "服务内容",
      dataIndex: "serviceTitle",
      key: "serviceTitle",
      render: (_, row) => (
        <div>
          <p className="text-sm font-medium">{row.serviceTitle}</p>
          {row.appointment && <Tag>预约 {new Date(row.appointment).toLocaleString()}</Tag>}
          {row.status === "pendingTake" && row.nudgedAt && row.refundStatus !== "pending" && (
            <Tag color="red">老板催单 {new Date(row.nudgedAt).toLocaleTimeString()}</Tag>
          )}
          {row.gamePlatform && (
            <small>
              {row.gamePlatform === "pc" ? "端游" : "手游"} · {row.gameName} · {row.categoryName}
            </small>
          )}
          <p className="text-[10px] text-slate-500">
            {row.quantityText} {row.region} {row.gameId}
          </p>
        </div>
      )
    },
    {
      title: "金额",
      dataIndex: "amount",
      key: "amount",
      width: 120,
      render: (amount: number) => `¥${amount.toFixed(2)}`
    },
    {
      title: "状态",
      dataIndex: "status",
      key: "status",
      width: 120,
      render: (status: OrderStatus, row) => {
        if (row.paymentAlert) return <Tag color="error">{row.paymentAlert}</Tag>;
        if (row.refundProcessing)
          return (
            <Tag
              color={row.refundPhase === "insufficient" || !row.refundNextAt ? "error" : "warning"}
            >
              {refundLabel(row)}
            </Tag>
          );
        if (row.refundStatus === "pending") return <Tag color="warning">退款待处理</Tag>;
        if (row.refundStatus === "approved") return <Tag color="error">已退款</Tag>;
        if (row.disputeReason && !row.disputeResult && status === "pendingDone")
          return <Tag color="red">验收异议</Tag>;
        if (status === "pendingTake" && row.needsChoice)
          return <Tag color="purple">待老板重选</Tag>;
        if (status === "pendingTake" && (row.waitSeconds ?? 0) >= (row.staffAfter ?? 3) * 60)
          return (
            <Tag color="orange">
              {row.assignedWorkerId ? "待接单" : "待分配"} · 已等
              {Math.floor((row.waitSeconds ?? 0) / 60)}分钟
            </Tag>
          );
        return (
          <Tag color={statusColorMap[status]}>
            {status === "pendingTake" && !row.assignedWorkerId
              ? "待分配"
              : status === "serving" && !row.startedAt
                ? "待开始"
                : statusLabelMap[status]}
          </Tag>
        );
      }
    },
    {
      title: "创建时间",
      dataIndex: "createdAt",
      key: "createdAt",
      width: 160
    },
    {
      title: "创建人",
      key: "createdBy",
      width: 160,
      render: (_, row) =>
        row.creatorName ? `${row.creatorName}（${row.createdBy}）` : row.createdBy
    },
    {
      title: "指派打手",
      key: "assignedWorker",
      width: 120,
      render: (_, row) => {
        const assignedId = row.assignedWorkerId?.trim();
        const preference = row.preferredWorkerName ? (
          <span className="block text-xs text-violet-600">
            下单自选 · {row.preferredWorkerName}
          </span>
        ) : null;
        if (!assignedId && (row.refundStatus === "pending" || row.refundStatus === "approved"))
          return "—";
        if (!assignedId)
          return (
            <span className="text-xs text-slate-400">
              {row.needsChoice ? "待老板重选" : row.status === "pendingTake" ? "待分配" : "未指派"}
              {preference}
            </span>
          );
        const name = workerNameByUserId.get(assignedId);
        return (
          <>
            <Tag color="blue">{name ?? assignedId}</Tag>
            {preference}
          </>
        );
      }
    },
    {
      title: "操作",
      key: "actions",
      align: "left",
      width: 200,
      render: (_, row) => {
        const assigned = Boolean(row.assignedWorkerId?.trim());
        const canAssign =
          session?.profile.permissions.includes("order.dispatch") &&
          !row.needsChoice &&
          ["pendingTake", "serving"].includes(row.status) &&
          row.refundStatus !== "pending";
        const canCancel =
          session?.profile.permissions.includes("order.write") && row.status === "pendingPay";
        return (
          <div className="flex flex-wrap items-center justify-start gap-1">
            <Button type="text" size="small" onClick={() => handleViewDetail(row)}>
              {row.complaint && !row.resolution ? "处理投诉" : "查看详情"}
            </Button>
            {canAssign && (!assigned || row.allowReplacement) ? (
              <Button type="text" size="small" onClick={() => handleOpenAssign(row)}>
                {assigned ? "改派" : "指派"}
              </Button>
            ) : null}
            {canAssign && assigned && row.status === "pendingTake" ? (
              <Popconfirm
                title="确认撤销指派？"
                okText="撤销"
                cancelText="取消"
                onConfirm={() => handleUnassign(row)}
              >
                <Button type="text" size="small" danger>
                  撤销
                </Button>
              </Popconfirm>
            ) : null}
            {canCancel ? (
              <Popconfirm
                title="确认取消该订单？"
                description="取消后订单将变为已取消状态，且无法恢复。"
                okText="确认取消"
                cancelText="再想想"
                onConfirm={() => handleCancelOrder(row)}
              >
                <Button type="text" size="small" danger>
                  取消订单
                </Button>
              </Popconfirm>
            ) : null}
          </div>
        );
      }
    }
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Typography.Title level={3} className="!mb-1">
            订单管理
          </Typography.Title>
          <Typography.Paragraph className="!mb-0 !text-slate-500">
            根据订单状态追踪服务进度与交付结果
          </Typography.Paragraph>
        </div>
      </div>

      <div className="rounded-xl bg-white p-3">
        <Form className="flex flex-wrap items-end gap-3" layout="inline" onFinish={handleSearch}>
          <Form.Item className="mb-0 min-w-[260px] flex-1" label="关键词">
            <Input
              allowClear
              value={keyword}
              onChange={(event) => setKeyword(event.target.value)}
              placeholder="搜索订单号、游戏 ID 或服务内容"
            />
          </Form.Item>
          <Form.Item className="mb-0 w-[220px]" label="订单状态">
            <Select
              className="w-full"
              value={statusFilter}
              onChange={(value) => setStatusFilter(value)}
              options={[
                { label: "全部", value: "all" },
                { label: "待处理验收异议", value: "disputes" },
                { label: "超时待介入", value: "waiting" },
                { label: "待客服分配", value: "unassigned" },
                { label: "退款跟进", value: "refunds" },
                { label: "待处理投诉", value: "complaints" },
                { label: "待付款", value: "pendingPay" },
                { label: "待接单", value: "pendingTake" },
                { label: "服务中", value: "serving" },
                { label: "待结单", value: "pendingDone" },
                { label: "已完成", value: "done" },
                { label: "已取消", value: "cancelled" }
              ]}
            />
          </Form.Item>
          <Form.Item className="mb-0">
            <div className="flex items-end gap-2">
              <Button type="primary" htmlType="submit">
                查询
              </Button>
              <Button onClick={handleResetSearch}>重置</Button>
              <Button icon={<ReloadOutlined />} onClick={handleRefresh} loading={loading}>
                刷新
              </Button>
            </div>
          </Form.Item>
        </Form>
      </div>

      <Card className="rounded-2xl border-0 shadow-sm" bodyStyle={{ padding: 0 }}>
        <Table
          rowKey="id"
          loading={loading}
          columns={columns}
          dataSource={rows}
          pagination={{
            current: page,
            total,
            pageSize: 10,
            showSizeChanger: false,
            onChange: (n) => loadOrders(currentQuery, n)
          }}
        />
      </Card>

      <Modal
        title={assignTarget?.assignedWorkerId?.trim() ? "改派订单" : "指派订单"}
        open={assignTarget != null}
        onOk={handleConfirmAssign}
        onCancel={handleCloseAssign}
        okText="确认指派"
        cancelText="取消"
        confirmLoading={assigning}
        okButtonProps={{ disabled: !selectedWorkerId }}
      >
        <div className="space-y-3">
          <p className="!mb-0 text-sm text-slate-500">
            订单：
            {assignTarget?.status === "serving" && (
              <strong>换人后原打手立即失去操作权限，新打手需重新确认。请先核实服务进度。</strong>
            )}
            {assignTarget?.gameId} · {assignTarget?.region} · {assignTarget?.note} <br />
            {assignTarget?.gamePlatform &&
              [
                assignTarget.gamePlatform === "pc" ? "端游" : "手游",
                assignTarget.gameName,
                assignTarget.categoryName,
                ""
              ].join(" · ")}
            {assignTarget?.serviceTitle}（{assignTarget?.orderNo}）
          </p>
          <Select
            showSearch
            className="w-full"
            placeholder="选择打手"
            value={selectedWorkerId || undefined}
            onChange={(value) => setSelectedWorkerId(value)}
            optionFilterProp="label"
            options={workers
              .filter(
                (w) =>
                  w.services?.some(
                    (c) =>
                      c.productId === assignTarget?.productId &&
                      c.gamePlatform === assignTarget?.gamePlatform &&
                      c.gameName === assignTarget?.gameName
                  ) &&
                  w.userId !== assignTarget?.assignedWorkerId &&
                  w.userId !== assignTarget?.userId
              )
              .map((w) => ({
                label:
                  [w.workerNickname, w.workerCode, w.realName].filter(Boolean).join(" · ") +
                  " · " +
                  (w.presenceMode === "away"
                    ? "暂离"
                    : w.presenceMode === "online"
                      ? "在线"
                      : "休整") +
                  " · " +
                  w.active +
                  " 单 · " +
                  w.userId.slice(-6) +
                  (w.shift?.leave
                    ? " · 请假"
                    : w.shift?.finish
                      ? " · 即将下线"
                      : w.shift?.free
                        ? " · " + w.shift.free + " 空闲"
                        : "") +
                  (w.shift?.noBooking ? " · 不预约" : "") +
                  (w.slots || [])
                    .map((t) => {
                      const start = assignTarget?.appointment
                          ? Date.parse(assignTarget.appointment)
                          : Date.now(),
                        end = start + ((assignTarget?.timer?.duration || 0) * 60000 || Infinity);
                      return (
                        " · " +
                        (t.end ? new Date(t.end).toLocaleString() + "结束" : "结束待定") +
                        (start < (t.end ?? Infinity) && t.start < end ? " ⚠可能冲突" : "")
                      );
                    })
                    .join(""),
                value: w.userId
              }))}
            notFoundContent="暂无匹配打手，请在打手管理中授权该商品"
          />
        </div>
      </Modal>
    </div>
  );
};
