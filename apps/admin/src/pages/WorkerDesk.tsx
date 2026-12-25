import { useCallback } from "react";
import { useState, useEffect } from "react";
import {
  App,
  Card,
  Space,
  Button,
  Form,
  Input,
  InputNumber,
  Select,
  Image,
  Table,
  Tag,
  Popconfirm,
  Modal,
  Segmented
} from "antd";
import { clubRequest } from "../services/order/api";
const kinds: Record<string, string> = {
  feedback: "满意度反馈",
  recheck: "复核",
  profile: "公开资料",
  promotion: "晋级",
  incident: "履约申诉",
  appeal: "评价复核",
  decline: "拒单免责",
  exit: "退押退出"
};
const labels: Record<string, string> = {
  review: "原评价",
  rating: "星级",
  recent: "近30天完成",
  positive: "好评率（%）",
  issues: "核实投诉",
  original: "原处理意见",
  ref: "原申请",
  score: "满意度",
  text: "说明",
  orderNo: "订单号",
  refundReason: "退款原因",
  workerNickname: "昵称",
  skills: "技能",
  experience: "战绩",
  serviceHours: "时间",
  maps: "地图",
  voice: "语音",
  bio: "简介",
  amount: "押金（元）"
};
type Apply = {
  id: string;
  userId: string;
  kind: string;
  status: string;
  payload: Record<string, string | number | string[]>;
  result?: string;
  createdAt: string;
  actor?: string;
};
type Data = {
  workers: { userId: string; realName: string; withdrawFrozen?: boolean; grade: string }[];
  queue: {
    id: string;
    orderNo: string;
    status: string;
    serviceTitle: string;
    refundStatus: string;
    missedAt?: string;
    startAlert: number;
    submittedAt: string;
    startRequestedAt: string;
  }[];
  cases: Apply[];
  finance: boolean;
  policy: Record<string, number>;
};
const config = {
  first: "首次提醒（分钟）",
  second: "二次提醒（分钟）",
  staff: "客服跟进（分钟）",
  hours: "自动验收（小时，0关闭）",
  jobs: "晋级近30天单量",
  positive: "晋级好评率 %"
};
const status: Record<string, string> = {
  pending: "待审核",
  approved: "已通过",
  payable: "待退押",
  rejected: "已驳回",
  paid: "已退押"
};
export function WorkerDesk() {
  const { message } = App.useApp();
  const [resources, settings] = useState<{ featured: string[]; news: string; training: string }>();
  useEffect(() => {
    void clubRequest<NonNullable<typeof resources>>("resources")
      .then(settings)
      .catch((e: Error) => message.error(e.message));
  }, [message]);
  const [data, set] = useState<Data>(),
    [current, select] = useState<Apply>(),
    [result, note] = useState(""),
    [images, show] = useState<string[]>([]),
    [image, upload] = useState(""),
    [uid, pick] = useState(""),
    [reason, explain] = useState(""),
    [busy, lock] = useState(false),
    [history, toggle] = useState(false);
  const load = useCallback(
    () =>
      clubRequest<Data>("worker-cases" + (history ? "?history=1" : ""))
        .then(set)
        .catch((e: Error) => message.error(e.message)),
    [history, message]
  );
  useEffect(() => {
    void load();
  }, [load]);
  async function save(path: string, body: object) {
    if (busy) return;
    lock(true);
    try {
      await clubRequest(path, body);
      message.success("已处理");
      select(undefined);
      explain("");
      await load();
    } catch (e) {
      message.error((e as Error).message);
    } finally {
      lock(false);
    }
  }
  const person = (id: string) => data?.workers.find((w) => w.userId === id);
  async function open(c: Apply) {
    try {
      const list = await clubRequest<string[]>("case-proof?id=" + encodeURIComponent(c.id));
      show(list);
      upload("");
      note("");
      select(c);
    } catch (e) {
      message.error((e as Error).message);
    }
  }
  if (!data) return <Button onClick={() => void load()}>加载工作台</Button>;
  const selected = person(uid);
  return (
    <Space direction="vertical" size="middle" style={{ width: "100%" }}>
      <Card title="开工确认与超时验收" extra={<Button onClick={() => void load()}>刷新</Button>}>
        <Table
          rowKey="id"
          size="small"
          dataSource={data.queue}
          pagination={{ pageSize: 8 }}
          columns={[
            { title: "订单号", dataIndex: "orderNo" },
            { title: "服务", dataIndex: "serviceTitle" },
            {
              title: "提交时间",
              render: (_, r) =>
                new Date(r.missedAt || r.submittedAt || r.startRequestedAt).toLocaleString()
            },
            {
              title: "待办",
              render: (_, r) =>
                r.refundStatus === "pending" ? (
                  "暂停 · 退款中"
                ) : r.status === "pendingTake" ? (
                  <Button href="/order-management">漏接 · 重新安排</Button>
                ) : r.status === "serving" ? (
                  <Popconfirm
                    title="双方已就绪，开始记录服务时间？"
                    onConfirm={() => void save("begin", { id: r.id })}
                  >
                    <Button>{r.startAlert === 2 ? "已超时 · " : ""}确认开工</Button>
                  </Popconfirm>
                ) : (
                  <Tag color="orange">联系老板核对凭证</Tag>
                )
            }
          ]}
        />
      </Card>
      <Card
        title="打手申请与申诉"
        extra={
          <Segmented
            value={history ? "历史" : "待处理"}
            options={["待处理", "历史"]}
            onChange={(v) => toggle(v === "历史")}
          />
        }
      >
        <Table
          rowKey="id"
          size="small"
          dataSource={data.cases}
          columns={[
            {
              title: "时间",
              render: (_, c) =>
                new Date(c.createdAt).toLocaleString() +
                (c.status === "pending" && Date.now() - Date.parse(c.createdAt) > 86400000
                  ? " · 已超24小时"
                  : "")
            },
            { title: "打手", render: (_, c) => person(c.userId)?.realName || c.userId },
            { title: "事项", render: (_, c) => kinds[c.kind] },
            { title: "订单", render: (_, c) => c.payload.orderNo || "—" },
            { title: "状态", render: (_, c) => status[c.status] },
            { title: "处理说明", dataIndex: "result" },
            {
              title: "操作",
              render: (_, c) => <Button onClick={() => void open(c)}>查看与处理</Button>
            }
          ]}
        />
      </Card>
      {data.finance && (
        <>
          <Card title="验收与晋级规则">
            <Form
              initialValues={data.policy}
              layout="inline"
              onFinish={(v: Record<string, number>) => void save("worker-policy", v)}
            >
              {Object.entries(config).map(([name, label]) => (
                <Form.Item key={name} label={label} name={name} rules={[{ required: true }]}>
                  <InputNumber min={0} precision={0} />
                </Form.Item>
              ))}
              <Button htmlType="submit">保存规则</Button>
            </Form>
            自动验收期限按新订单约定锁定。关闭后暂停自动验收，恢复后继续按订单原期限检查。晋级需人工审核。
          </Card>
          <Card title="账户提现风控">
            <Space>
              <Select
                style={{ width: 230 }}
                showSearch
                optionFilterProp="label"
                placeholder="选择打手"
                onChange={pick}
                options={data.workers.map((w) => ({
                  value: w.userId,
                  label:
                    w.realName + " · " + w.userId.slice(-6) + (w.withdrawFrozen ? "（已冻结）" : "")
                }))}
              />
              <Input
                value={reason}
                onChange={(e) => explain(e.target.value)}
                placeholder="填写操作原因"
              />
              <Popconfirm
                title="确认变更该账户提现权限？"
                onConfirm={() =>
                  void save("freeze", { userId: uid, freeze: !selected?.withdrawFrozen, reason })
                }
              >
                <Button disabled={!selected || !reason.trim()}>
                  {selected?.withdrawFrozen ? "恢复提现" : "冻结提现"}
                </Button>
              </Popconfirm>
            </Space>
          </Card>
        </>
      )}
      {data.finance && resources && (
        <Card title="打手公告、培训与优秀认证">
          <Form
            initialValues={resources}
            layout="vertical"
            onFinish={(v: Record<string, unknown>) => void save("resources", v)}
          >
            <Form.Item name="news" label="内部公告">
              <Input.TextArea rows={3} maxLength={3000} />
            </Form.Item>
            <Form.Item name="training" label="培训内容">
              <Input.TextArea rows={5} maxLength={6000} />
            </Form.Item>
            <Form.Item name="featured" label="优秀打手">
              <Select
                mode="multiple"
                options={data.workers.map((w) => ({
                  value: w.userId,
                  label: w.realName + " · " + w.userId.slice(-6)
                }))}
              />
            </Form.Item>
            <Button htmlType="submit">发布</Button>
          </Form>
        </Card>
      )}
      <Modal
        title={current && kinds[current.kind] + " · " + person(current.userId)?.realName}
        open={!!current}
        onCancel={() => select(undefined)}
        footer={null}
      >
        {current && (
          <>
            {Object.entries(current.payload).map(([k, v]) =>
              labels[k] && v != null ? (
                <p key={k}>
                  {labels[k]} · {k === "amount" ? (Number(v) / 100).toFixed(2) : v}
                </p>
              ) : null
            )}
            <Image.PreviewGroup>
              {[
                current.payload.workerAvatar,
                ...(Array.isArray(current.payload.album) ? current.payload.album : []),
                ...images
              ].map((u, i) =>
                typeof u === "string" && u ? <Image key={i} width={100} src={u} /> : null
              )}
            </Image.PreviewGroup>
            <p>
              {current.result} {current.actor}
            </p>
            {current.kind === "decline" && <p>通过后该次拒单免计一次。</p>}
            {current.kind === "exit" &&
              current.status === "payable" &&
              current.payload.amount !== 0 && (
                <p>
                  人工退押完成后上传凭证，确认后关闭打手权限。
                  <input
                    type="file"
                    accept="image/png,image/jpeg"
                    onChange={(e) => {
                      upload("");
                      const file = e.target.files?.[0];
                      if (!file) return;
                      if (file.size > 5000000) return void message.error("凭证限5MB");
                      const reader = new FileReader();
                      reader.onload = () =>
                        upload(
                          (typeof reader.result === "string" ? reader.result : "").split(",")[1]
                        );
                      reader.readAsDataURL(file);
                    }}
                  />
                </p>
              )}
            {current.status === "pending" &&
              !current.actor &&
              ["appeal", "incident", "decline", "feedback", "recheck"].includes(current.kind) && (
                <Button onClick={() => void save("take-case", { id: current.id })}>
                  受理并核实
                </Button>
              )}
            {["pending", "payable"].includes(current.status) && (
              <>
                <Input.TextArea
                  placeholder="处理说明（会通知打手）"
                  value={result}
                  onChange={(e) => note(e.target.value)}
                  maxLength={500}
                />
                <Space>
                  {(current.status === "payable" ? ["paid", "reject"] : ["approve", "reject"]).map(
                    (action) => (
                      <Popconfirm
                        key={action}
                        title="确认提交处理结果？"
                        onConfirm={() =>
                          void save("worker-review", { id: current.id, result, action, image })
                        }
                      >
                        <Button
                          disabled={
                            busy ||
                            !result.trim() ||
                            (action === "paid" && current.payload.amount !== 0 && !image)
                          }
                        >
                          {action === "paid"
                            ? current.payload.amount === 0
                              ? "零押金确认退出"
                              : "登记已退押"
                            : action === "approve"
                              ? "通过"
                              : "驳回"}
                        </Button>
                      </Popconfirm>
                    )
                  )}
                </Space>
              </>
            )}
          </>
        )}
      </Modal>
    </Space>
  );
}
