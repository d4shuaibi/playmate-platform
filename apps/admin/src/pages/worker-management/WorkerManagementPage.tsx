import { clubRequest } from "../../services/order/api";
import { workerServices, saveServices } from "../../services/worker/api";
import { ReloadOutlined } from "@ant-design/icons";
import {
  Button,
  Card,
  Form,
  Input,
  Modal,
  Segmented,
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
  changeGrade,
  documentPreview,
  requestAuditWorkerApplication,
  requestDisableWorker,
  requestEnableWorker,
  requestWorkerApplications,
  requestWorkers
} from "../../services/worker/api";
import {
  type Worker,
  type WorkerJoinApplication,
  type WorkerJoinStatus,
  type WorkerStatus
} from "../../services/worker/types";

type TabKey = "applications" | "workers";

const joinStatusLabelMap: Record<WorkerJoinStatus, string> = {
  submitted: "已提交",
  reviewing: "审核中",
  approved: "已通过",
  rejected: "已拒绝"
};

const joinStatusColorMap: Record<WorkerJoinStatus, string> = {
  submitted: "default",
  reviewing: "processing",
  approved: "success",
  rejected: "error"
};

const workerStatusLabelMap: Record<WorkerStatus, string> = {
  active: "正常",
  disabled: "禁用"
};

const workerStatusColorMap: Record<WorkerStatus, string> = {
  active: "success",
  disabled: "error"
};

export const WorkerManagementPage = () => {
  const session = getAdminAuthSession();
  type Candidate = Pick<Worker, "id" | "workerCode" | "workerNickname">;
  const [target, configure] = useState<Candidate | null>(null),
    [fresh, newJoin] = useState(false),
    [tags, setTags] = useState<string[]>([]),
    [reason, explain] = useState("");
  const [options, setOptions] = useState<{ label: string; value: string }[]>([]);
  const [ids, selectIds] = useState<string[]>([]);
  const [busy, saving] = useState(false);
  async function openServices(row: Candidate, first = false) {
    newJoin(first);
    setTags([]);
    explain("");
    try {
      const data = await workerServices(accessToken, row.id);
      setOptions(data);
      selectIds(data.filter((p) => p.selected).map((p) => p.value));
      configure(row);
    } catch {
      message.error("可接商品加载失败，请重试");
    }
  }
  async function save() {
    if (!target || busy) return;
    saving(true);
    try {
      if (fresh && tags.length && !reason.trim()) {
        message.warning("请填写认证依据");
        return;
      }
      await saveServices(accessToken, target.id, ids);
      if (fresh && tags.length) {
        try {
          await clubRequest("certify", { id: target.id, tags, reason });
        } catch {
          message.warning("商品授权已保存，认证未成功，请核对依据后重试");
          return;
        }
      }
      configure(null);
      message.success("可接商品已更新");
    } catch {
      message.error("保存失败，请重新核对商品");
    } finally {
      saving(false);
    }
  }
  const accessToken = session?.accessToken ?? "";
  const navigate = useNavigate();

  const [tab, setTab] = useState<TabKey>("applications");
  const [keyword, setKeyword] = useState("");
  const [applicationStatus, setApplicationStatus] = useState<"all" | WorkerJoinStatus>("all");
  const [workerJoinStatus, setWorkerJoinStatus] = useState<"all" | WorkerJoinStatus>("all");
  const [workerStatus, setWorkerStatus] = useState<"all" | WorkerStatus>("all");

  const [applicationRows, setApplicationRows] = useState<WorkerJoinApplication[]>([]);
  const [workerRows, setWorkerRows] = useState<Worker[]>([]);
  const [loading, setLoading] = useState(false);

  const currentApplicationQuery = useMemo(() => {
    return {
      keyword: keyword.trim(),
      status: applicationStatus === "all" ? undefined : applicationStatus
    };
  }, [keyword, applicationStatus]);

  const currentWorkerQuery = useMemo(() => {
    return {
      keyword: keyword.trim(),
      joinStatus: workerJoinStatus === "all" ? undefined : workerJoinStatus,
      status: workerStatus === "all" ? undefined : workerStatus
    };
  }, [keyword, workerJoinStatus, workerStatus]);

  const loadData = useCallback(() => {
    if (!accessToken) return;
    setLoading(true);
    void (async () => {
      try {
        if (tab === "applications") {
          const data = await requestWorkerApplications(accessToken, currentApplicationQuery);
          setApplicationRows(data.items);
          return;
        }
        const data = await requestWorkers(accessToken, currentWorkerQuery);
        setWorkerRows(data.items);
      } catch (error) {
        message.error(error instanceof Error ? error.message : "加载失败");
      } finally {
        setLoading(false);
      }
    })();
  }, [accessToken, tab, currentApplicationQuery, currentWorkerQuery]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleReset = () => {
    setKeyword("");
    setApplicationStatus("all");
    setWorkerJoinStatus("all");
    setWorkerStatus("all");
    message.success("已重置");
    setTimeout(() => loadData(), 0);
  };

  const handleRefresh = () => {
    loadData();
    message.success("已刷新");
  };

  const handleAudit = async (row: WorkerJoinApplication, action: "approve" | "reject") => {
    if (!accessToken) return;

    if (action === "reject") {
      let reason = "";
      const ok = await new Promise<boolean>((resolve) => {
        Modal.confirm({
          title: "拒绝申请",
          content: (
            <div className="space-y-2">
              <p className="text-sm text-slate-600">请输入拒绝原因（可选）</p>
              <Input
                onChange={(e) => (reason = e.target.value)}
                placeholder="例如：资料不完整/信息不一致"
              />
            </div>
          ),
          okText: "确认拒绝",
          cancelText: "取消",
          onOk: () => resolve(true),
          onCancel: () => resolve(false)
        });
      });
      if (!ok) return;

      setLoading(true);
      try {
        await requestAuditWorkerApplication(accessToken, row.id, {
          action: "reject",
          rejectReason: reason
        });
        message.success("已拒绝");
        loadData();
      } catch (error) {
        message.error(error instanceof Error ? error.message : "操作失败");
      } finally {
        setLoading(false);
      }
      return;
    }

    setLoading(true);
    try {
      const [front, back] = await Promise.all(
        [row.idCardFrontUrl, row.idCardBackUrl].map((ref) => documentPreview(accessToken, ref))
      );
      if (!front || !back) throw new Error("证件照片读取失败，请核实后再审核");
      let grade = "normal";
      const confirmed = await new Promise<boolean>((resolve) =>
        Modal.confirm({
          title: "请核对本人资料、证件正反面与有效期",
          width: 680,
          content: (
            <div>
              <p>
                {row.realName} · {row.idNo}
              </p>
              <p>
                考核定档
                <Select
                  defaultValue="normal"
                  style={{ width: 240 }}
                  onChange={(value) => {
                    grade = value;
                  }}
                  options={[
                    { value: "normal", label: "普通 · 平台抽成 20%" },
                    { value: "top", label: "顶级 · 平台抽成 15%" }
                  ]}
                />
              </p>
              <p>{row.cardReview || "历史申请，请人工核验"}</p>
              <img
                src={front}
                alt="人像面"
                style={{ width: "100%", maxHeight: "32vh", objectFit: "contain" }}
              />
              <img
                src={back}
                alt="国徽面"
                style={{ width: "100%", maxHeight: "32vh", objectFit: "contain" }}
              />
            </div>
          ),
          okText: "已核实，确认通过",
          cancelText: "返回",
          onOk: () => resolve(true),
          onCancel: () => resolve(false)
        })
      );
      if (!confirmed) return;
      const result = await requestAuditWorkerApplication(accessToken, row.id, {
        action: "approve",
        grade
      });
      if (result.workerId)
        await openServices(
          { id: result.workerId, workerNickname: row.workerNickname || row.realName },
          true
        );
      message.success("已通过");
      loadData();
    } catch (error) {
      message.error(error instanceof Error ? error.message : "操作失败");
    } finally {
      setLoading(false);
    }
  };

  const handleEditWorker = (row: Worker) => {
    void navigate(`/worker-management/edit/${encodeURIComponent(row.id)}`);
  };

  const handleToggleWorker = async (row: Worker) => {
    if (!accessToken) return;
    const nextAction = row.status === "disabled" ? "enable" : "disable";
    setLoading(true);
    try {
      if (nextAction === "enable") {
        await requestEnableWorker(accessToken, row.id);
        message.success("已启用");
      } else {
        await requestDisableWorker(accessToken, row.id);
        message.success("打手已禁用，已有订单不会自动取消，请检查并处理未完成订单", 6);
      }
      loadData();
    } catch (error) {
      message.error(error instanceof Error ? error.message : "操作失败");
    } finally {
      setLoading(false);
    }
  };

  const applicationColumns: ColumnsType<WorkerJoinApplication> = [
    {
      title: "申请单号",
      dataIndex: "refNo",
      key: "refNo",
      width: 190,
      render: (_, row) => (
        <div>
          <p className="text-sm font-semibold">{row.refNo}</p>
          <p className="text-[10px] text-slate-500">{row.createdAt}</p>
        </div>
      )
    },
    {
      title: "待审公开资料",
      width: 210,
      render: (_, row) => (
        <div style={{ overflowWrap: "anywhere" }}>
          {row.workerAvatar && <img width={48} height={48} src={row.workerAvatar} alt="待审头像" />}
          <strong>{row.workerNickname || "未设置昵称"}</strong>
          <div>{row.bio}</div>
        </div>
      )
    },
    {
      title: "申请人",
      dataIndex: "realName",
      key: "realName",
      width: 160,
      render: (_, row) => (
        <div>
          <p className="text-sm font-medium">{row.realName}</p>
          <p className="text-[10px] text-slate-500">{row.phone}</p>
        </div>
      )
    },
    { title: "年龄", dataIndex: "age", key: "age", width: 80 },
    { title: "考核类型", dataIndex: "assessmentType", key: "assessmentType", width: 160 },
    {
      title: "状态",
      dataIndex: "status",
      key: "status",
      width: 120,
      render: (status: WorkerJoinStatus) => (
        <Tag color={joinStatusColorMap[status]}>{joinStatusLabelMap[status]}</Tag>
      )
    },
    {
      title: "拒绝原因",
      dataIndex: "rejectReason",
      key: "rejectReason",
      render: (v?: string) => (v ? <span className="text-sm text-slate-700">{v}</span> : "-")
    },
    {
      title: "操作",
      key: "actions",
      align: "left",
      width: 180,
      render: (_, row) => (
        <div className="flex flex-wrap items-center justify-start gap-1">
          <Button
            type="text"
            size="small"
            disabled={row.status !== "reviewing"}
            onClick={() => void handleAudit(row, "approve")}
          >
            通过
          </Button>
          <Button
            type="text"
            size="small"
            danger
            disabled={row.status !== "reviewing"}
            onClick={() => void handleAudit(row, "reject")}
          >
            拒绝
          </Button>
        </div>
      )
    }
  ];

  const workerColumns: ColumnsType<Worker> = [
    {
      title: "考核档位",
      width: 148,
      render: (_, row) => (
        <Select
          style={{ width: 130 }}
          value={row.grade}
          options={[
            { value: "normal", label: "普通 · 20%" },
            { value: "top", label: "顶级 · 15%" }
          ]}
          onChange={(grade) =>
            Modal.confirm({
              title: "确认调整" + row.realName + "的档位？",
              content: "只影响此后接单的抽成，已接订单不变。",
              onOk: async () => {
                try {
                  await changeGrade(accessToken, row.id, grade);
                  loadData();
                } catch {
                  message.error("调整失败");
                }
              }
            })
          }
        />
      )
    },
    {
      title: "打手昵称 / 编号",
      width: 190,
      render: (_, row) => (
        <div>
          {row.workerAvatar && (
            <img
              src={row.workerAvatar}
              width={36}
              height={36}
              alt="打手头像"
              style={{ borderRadius: "50%", objectFit: "cover" }}
            />
          )}
          <strong>{row.workerNickname || "待补昵称"}</strong>
          <div>{row.workerCode}</div>
        </div>
      )
    },
    {
      title: "真实姓名",
      dataIndex: "realName",
      key: "realName",
      width: 180,
      render: (_, row) => (
        <div>
          <p className="text-sm font-semibold">{row.realName}</p>
          <p className="text-[10px] text-slate-500">{row.phone}</p>
        </div>
      )
    },
    { title: "用户ID", dataIndex: "userId", key: "userId", width: 200 },
    {
      title: "入驻状态",
      dataIndex: "joinStatus",
      key: "joinStatus",
      width: 120,
      render: (v: WorkerJoinStatus) => (
        <Tag color={joinStatusColorMap[v]}>{joinStatusLabelMap[v]}</Tag>
      )
    },
    { title: "考核类型", dataIndex: "assessmentType", key: "assessmentType", width: 160 },
    {
      title: "状态",
      dataIndex: "status",
      key: "status",
      width: 120,
      render: (v: WorkerStatus) => (
        <Tag color={workerStatusColorMap[v]}>{workerStatusLabelMap[v]}</Tag>
      )
    },
    { title: "创建时间", dataIndex: "createdAt", key: "createdAt", width: 180 },
    {
      title: "操作",
      key: "actions",
      align: "left",
      width: 140,
      render: (_, row) => (
        <div className="flex flex-wrap items-center justify-start gap-1">
          {session?.profile.permissions.includes("worker.audit") && (
            <Button size="small" type="link" onClick={() => void openServices(row)}>
              可接商品
            </Button>
          )}
          {session?.profile.permissions.includes("worker.write") && (
            <>
              <Button type="text" size="small" onClick={() => handleEditWorker(row)}>
                修改
              </Button>
              <Button type="text" size="small" onClick={() => void handleToggleWorker(row)}>
                {row.status === "disabled" ? "启用" : "禁用"}
              </Button>
            </>
          )}
        </div>
      )
    }
  ];

  return (
    <div className="space-y-6">
      <Modal
        title={"可接商品 · " + (target?.workerNickname || target?.workerCode || "")}
        open={!!target}
        confirmLoading={busy}
        onOk={() => void save()}
        onCancel={() => configure(null)}
        okText="保存授权"
        cancelText="取消"
      >
        {fresh && (
          <>
            <p>审核已通过，请确认可接商品。未授权前不能接新单。</p>
            <Select
              mode="tags"
              style={{ width: "100%" }}
              value={tags}
              onChange={setTags}
              placeholder="认证标签（可选）"
              options={["技术考核通过", "沟通考核通过"].map((value) => ({ value }))}
            />
            {!!tags.length && (
              <Input
                value={reason}
                onChange={(e) => explain(e.target.value)}
                placeholder="认证依据"
                maxLength={200}
              />
            )}
          </>
        )}
        {["端游", "手游"].map((k) => (
          <Button
            key={k}
            onClick={() =>
              selectIds(options.filter((v) => v.label.includes(k)).map((v) => v.value))
            }
          >
            选中全部{k}
          </Button>
        ))}
        <p>按游戏、平台和商品授权。清空后不可接新单，已开始的服务不受影响。</p>
        <Select
          style={{ width: "100%" }}
          mode="multiple"
          showSearch
          optionFilterProp="label"
          options={options}
          value={ids}
          onChange={selectIds}
          placeholder="搜索游戏、平台或商品"
          allowClear
        />
      </Modal>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Typography.Title level={3} className="!mb-1">
            打手管理
          </Typography.Title>
          <Typography.Paragraph className="!mb-0 !text-slate-500">
            审核通过后，请为打手配置可接商品。
          </Typography.Paragraph>
        </div>
      </div>

      <Card className="rounded-2xl border-0 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Segmented<TabKey>
            value={tab}
            onChange={(v) => setTab(v)}
            options={[
              { label: "入驻申请", value: "applications" },
              { label: "打手列表", value: "workers" }
            ]}
          />
          <Button icon={<ReloadOutlined />} onClick={handleRefresh} loading={loading}>
            刷新
          </Button>
        </div>
      </Card>

      <div className="rounded-xl bg-white p-3">
        <Form className="flex flex-wrap items-end gap-3" layout="inline" onFinish={loadData}>
          <Form.Item className="mb-0 min-w-[260px] flex-1" label="关键词">
            <Input
              allowClear
              value={keyword}
              onChange={(event) => setKeyword(event.target.value)}
              placeholder={
                tab === "applications" ? "搜索申请单号/姓名/手机号" : "搜索姓名/手机号/用户ID"
              }
            />
          </Form.Item>

          {tab === "applications" ? (
            <Form.Item className="mb-0 w-[220px]" label="申请状态">
              <Select
                className="w-full"
                value={applicationStatus}
                onChange={(v) => setApplicationStatus(v)}
                options={[
                  { label: "全部", value: "all" },
                  { label: "审核中", value: "reviewing" },
                  { label: "已通过", value: "approved" },
                  { label: "已拒绝", value: "rejected" },
                  { label: "已提交", value: "submitted" }
                ]}
              />
            </Form.Item>
          ) : (
            <>
              <Form.Item className="mb-0 w-[220px]" label="入驻状态">
                <Select
                  className="w-full"
                  value={workerJoinStatus}
                  onChange={(v) => setWorkerJoinStatus(v)}
                  options={[
                    { label: "全部", value: "all" },
                    { label: "审核中", value: "reviewing" },
                    { label: "已通过", value: "approved" },
                    { label: "已拒绝", value: "rejected" },
                    { label: "已提交", value: "submitted" }
                  ]}
                />
              </Form.Item>
              <Form.Item className="mb-0 w-[220px]" label="打手状态">
                <Select
                  className="w-full"
                  value={workerStatus}
                  onChange={(v) => setWorkerStatus(v)}
                  options={[
                    { label: "全部", value: "all" },
                    { label: "正常", value: "active" },
                    { label: "禁用", value: "disabled" }
                  ]}
                />
              </Form.Item>
            </>
          )}

          <Form.Item className="mb-0">
            <div className="flex items-end gap-2">
              <Button type="primary" htmlType="submit">
                查询
              </Button>
              <Button onClick={handleReset}>重置</Button>
            </div>
          </Form.Item>
        </Form>
      </div>

      <Card className="rounded-2xl border-0 shadow-sm" bodyStyle={{ padding: 0 }}>
        {tab === "applications" ? (
          <Table
            rowKey="id"
            loading={loading}
            columns={applicationColumns}
            dataSource={applicationRows}
            pagination={{ pageSize: 10 }}
          />
        ) : (
          <Table
            rowKey="id"
            loading={loading}
            columns={workerColumns}
            dataSource={workerRows}
            pagination={{ pageSize: 10 }}
          />
        )}
      </Card>
    </div>
  );
};
