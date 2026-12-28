import { useState, useEffect, useRef } from "react";
import {
  Button,
  Card,
  Input,
  InputNumber,
  Modal,
  Select,
  Space,
  Table,
  Tag,
  Typography,
  Alert,
  message
} from "antd";
import { getValidAdminAccessToken } from "../../services/auth/token";
import { appEnv } from "../../config/env";
type Line = {
  orderNo: string;
  title: string;
  grade: string;
  gross: number;
  feePct: number;
  fee: number;
  deposit: number;
  net: number;
  state: string;
};
type Payout = {
  lineCount?: number;
  id: string;
  userId: string;
  status: string;
  amount: number;
  recovery: number;
  createdAt: string;
  scheduledDay: string | null;
  paidAt: string | null;
  reason: string | null;
  lines: Line[];
  paused?: boolean;
  reviewedBy?: string;
  paidBy?: string;
};
type Wallet = {
  grade: string;
  disabled: boolean;
  exitState?: string;
  deposit: { refunded?: number; paid: number; earned: number; held: number; target: number };
  receipts: { amount: number; createdAt: string; reference?: string; operatorId?: string }[];
  version: string;
  lines: Line[];
  amount: number;
  blocked: boolean;
  held: number;
  debt: number;
  recovery: number;
  requests: Payout[];
  adjustments: Line[];
  expectedDay: string;
};
const money = (n: number) => "¥" + (n / 100).toFixed(2);
const states: Record<string, string> = {
  pending: "待审核",
  approved: "待发放",
  paid: "已发放",
  rejected: "已驳回",
  void: "已失效"
};
const gradeName = (grade: string) => (grade === "top" ? "顶级" : "普通");
const localDay = (value: string) =>
  new Date(Date.parse(value) + 28800000).toISOString().slice(0, 10);

type Worker = { userId: string; realName: string; status: string; grade: string };
type Data = { workers: Worker[]; today: string; requests: Payout[] };
async function api<T>(path = "", data?: object): Promise<T> {
  const token = await getValidAdminAccessToken();
  const multipart = data instanceof FormData;
  const res = await fetch(appEnv.apiBaseUrl + "/finance" + path, {
    method: data ? "POST" : "GET",
    headers: {
      Authorization: "Bearer " + token,
      ...(data && !multipart ? { "Content-Type": "application/json" } : {})
    },
    body: multipart ? data : JSON.stringify(data)
  });
  const body = (await res.json()) as { code: number; message?: string; data: T };
  if (!res.ok || body.code !== 0) throw new Error(body.message || "操作失败");
  return body.data;
}
function Lines({ rows }: { rows: Line[] }) {
  return (
    <Table
      size="small"
      pagination={{ pageSize: 8 }}
      dataSource={rows}
      rowKey="orderNo"
      scroll={{ x: 670 }}
      columns={[
        {
          title: "订单 / 服务",
          render: (_, r) => (
            <>
              {r.orderNo}
              <br />
              {r.title}
            </>
          )
        },
        { title: "实付", render: (_, r) => money(r.gross) },
        {
          title: "抽成",
          render: (_, r) => gradeName(r.grade) + " " + r.feePct + "% · " + money(r.fee)
        },
        { title: "抵押金", render: (_, r) => money(r.deposit) },
        { title: "净额", render: (_, r) => money(r.net) }
      ]}
    />
  );
}
const notify = (e: unknown) => message.error(e instanceof Error ? e.message : "操作失败");
import { TradeFinance } from "../Sales";
export function FinancePage() {
  const [data, set] = useState<Data>(),
    [tab, change] = useState("pending"),
    [day, chooseDay] = useState(""),
    [query, search] = useState("");
  const [busy, loading] = useState(false),
    [current, select] = useState<Payout>(),
    [reason, note] = useState(""),
    [file, upload] = useState<File>(),
    [preview, show] = useState("");
  const [person, view] = useState<Worker>(),
    [wallet, account] = useState<Wallet>(),
    [cash, amount] = useState<number | null>(null),
    [reference, ref] = useState("");
  const seq = useRef(0);
  async function refresh() {
    const n = ++seq.current;
    try {
      const answer = await api<Data>("?compact=1");
      if (n === seq.current) set(answer);
    } catch (e) {
      notify(e);
    }
  }
  useEffect(() => {
    void refresh();
  }, []);
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview);
    },
    [preview]
  );
  const names = new Map(data?.workers.map((w) => [w.userId, w.realName]));
  const name = (id: string) => names.get(id) || id;
  const match = (id: string) =>
    [name(id), id].some((t) => t.toLowerCase().includes(query.trim().toLowerCase()));
  const pending = data?.requests.filter((r) => r.status === "pending") ?? [];
  const scheduled = data?.requests.filter((r) => r.status === "approved" && !r.paused) ?? [];
  const dates = [...new Set(scheduled.map((r) => r.scheduledDay || ""))].sort();
  const chosen = day || dates[0];
  const filtered = (
    tab === "pending"
      ? pending
      : tab === "approved"
        ? scheduled.filter((r) => r.scheduledDay === chosen)
        : (data?.requests ?? [])
  ).filter((r) => match(r.userId));
  const total = filtered.reduce((n, r) => n + r.amount, 0);
  const canPay = (r: Payout) =>
    !!data &&
    r.status === "approved" &&
    !r.paused &&
    !!r.scheduledDay &&
    r.scheduledDay <= data.today &&
    new Date(data.today).getUTCDay() === 1;
  async function handle(path: string, body: object) {
    loading(true);
    try {
      await api(path, body);
      message.success("登记成功");
      select(undefined);
      view(undefined);
      await refresh();
    } catch (e) {
      notify(e);
      await refresh();
    } finally {
      loading(false);
    }
  }
  function pay(r: Payout) {
    if (!file) return;
    const body = new FormData();
    body.append("file", file);
    Modal.confirm({
      title: "确认已经线下发放？",
      content: name(r.userId) + " · " + money(r.amount) + "，仅登记凭证，不会发起转账。",
      onOk: () => handle("/" + r.id + "/proof", body)
    });
  }
  async function proof(id: string) {
    try {
      const token = await getValidAdminAccessToken();
      const res = await fetch(appEnv.apiBaseUrl + "/finance/" + id + "/proof", {
        headers: { Authorization: "Bearer " + token }
      });
      if (!res.ok) throw new Error("凭证读取失败");
      show(URL.createObjectURL(await res.blob()));
    } catch (e) {
      notify(e);
    }
  }
  async function inspect(w: Worker) {
    loading(true);
    try {
      account(await api<Wallet>("/workers/" + encodeURIComponent(w.userId)));
      amount(null);
      ref("");
      view(w);
    } catch (e) {
      notify(e);
    } finally {
      loading(false);
    }
  }
  return (
    <div style={{ padding: 24 }}>
      <Space direction="vertical" size={16} style={{ width: "100%" }}>
        <TradeFinance />
        <Space>
          <Typography.Title level={3} style={{ margin: 0 }}>
            打手财务
          </Typography.Title>
          <Button onClick={() => void refresh()}>刷新</Button>
        </Space>
        <Alert
          showIcon
          type="info"
          message="按北京时间排期，审核通过后的下一个周一人工发放。转账前请刷新名单核对金额，转账后逐笔上传真实凭证。"
        />
        <Space wrap>
          {[
            ["pending", "待审核 " + pending.length],
            ["approved", "周一发放名单"],
            ["all", "全部记录"],
            ["workers", "押金与对账"]
          ].map(([key, title]) => (
            <Button
              key={key}
              type={key === tab ? "primary" : "default"}
              onClick={() => {
                change(key);
                search("");
                chooseDay("");
              }}
            >
              {title}
            </Button>
          ))}
          <Input.Search
            allowClear
            placeholder="打手姓名或用户 ID"
            value={query}
            onChange={(e) => search(e.target.value)}
            style={{ width: 218 }}
          />
          {tab === "approved" && (
            <Select
              style={{ width: 190 }}
              placeholder="暂无排期"
              value={chosen}
              onChange={chooseDay}
              options={dates.map((value) => ({ value, label: value + " 周一" }))}
            />
          )}
        </Space>
        <Card
          title={
            tab === "workers"
              ? "打手账户"
              : tab === "all"
                ? "申请记录（含账户暂缓）"
                : filtered.length +
                  " 笔 · " +
                  new Set(filtered.map((r) => r.userId)).size +
                  " 人 · 合计 " +
                  money(total)
          }
        >
          {tab === "workers" ? (
            <Table
              rowKey="userId"
              dataSource={data?.workers.filter((r) => match(r.userId))}
              columns={[
                { title: "打手", dataIndex: "realName" },
                { title: "用户 ID", dataIndex: "userId" },
                { title: "档位", render: (_, w) => gradeName(w.grade) },
                { title: "状态", render: (_, w) => (w.status === "disabled" ? "已禁用" : "正常") },
                {
                  title: "操作",
                  render: (_, w) => (
                    <Button disabled={busy} onClick={() => void inspect(w)}>
                      核对押金 / 登记实缴
                    </Button>
                  )
                }
              ]}
            />
          ) : (
            <Table
              rowKey="id"
              loading={!data}
              dataSource={filtered}
              scroll={{ x: 880 }}
              columns={[
                {
                  title: "打手",
                  render: (_, r) => (
                    <>
                      {name(r.userId)}
                      <br />
                      <Typography.Text type="secondary" copyable>
                        {r.userId}
                      </Typography.Text>
                    </>
                  )
                },
                { title: "申请日期", render: (_, r) => localDay(r.createdAt) },
                { title: "订单", render: (_, r) => (r.lineCount ?? r.lines.length) + " 笔" },
                { title: "申请金额", render: (_, r) => <b>{money(r.amount)}</b> },
                { title: "发放排期", render: (_, r) => r.scheduledDay || "—" },
                {
                  title: "状态",
                  render: (_, r) => (
                    <Tag color={r.status === "paid" ? "green" : "blue"}>
                      {states[r.status]}
                      {r.paused && ["pending", "approved"].includes(r.status) ? " · 账户暂缓" : ""}
                    </Tag>
                  )
                },
                {
                  title: "操作",
                  render: (_, r) => (
                    <Button
                      onClick={() => {
                        if (r.lineCount == null) select(r);
                        else {
                          const n = ++seq.current;
                          void api<Line[]>("/requests/" + encodeURIComponent(r.id) + "/lines")
                            .then((lines) => {
                              if (n === seq.current) select({ ...r, lines });
                            })
                            .catch(notify);
                        }
                        note("");
                        upload(undefined);
                      }}
                    >
                      {r.status === "pending"
                        ? "核对审核"
                        : canPay(r)
                          ? "上传发放凭证"
                          : "查看明细"}
                    </Button>
                  )
                }
              ]}
            />
          )}
        </Card>
      </Space>
      <Modal
        width={800}
        open={!!current}
        onCancel={() => select(undefined)}
        footer={null}
        destroyOnClose
        title="提现明细"
      >
        {current && (
          <Space direction="vertical" style={{ width: "100%" }}>
            <b>
              {name(current.userId)} · {money(current.amount)} · {states[current.status]}
            </b>
            <span>
              申请号 {current.id} 排期 {current.scheduledDay || "—"} 退款扣回{" "}
              {money(current.recovery)}
            </span>
            <Lines rows={current.lines} />
            {current.reason && <Alert message={current.reason} type="warning" />}
            {current.reviewedBy && <span>审核人 ID {current.reviewedBy}</span>}
            {current.status === "pending" && (
              <>
                <Input
                  maxLength={150}
                  value={reason}
                  placeholder="驳回时必填原因"
                  onChange={(e) => note(e.target.value)}
                />
                <Space>
                  <Button
                    danger
                    disabled={!reason.trim() || busy}
                    onClick={() =>
                      void handle("/" + current.id + "/review", { action: "reject", reason })
                    }
                  >
                    驳回并释放余额
                  </Button>
                  <Button
                    type="primary"
                    disabled={busy || current.paused}
                    onClick={() =>
                      Modal.confirm({
                        title: "确认审核通过？",
                        content: "将安排在下一个周一发放 " + money(current.amount),
                        onOk: () => handle("/" + current.id + "/review", { action: "approve" })
                      })
                    }
                  >
                    审核通过
                  </Button>
                </Space>
              </>
            )}
            {current.status === "approved" &&
              (canPay(current) ? (
                <>
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={(e) => upload(e.target.files?.[0])}
                  />
                  <Button
                    type="primary"
                    disabled={!file || busy || file.size > 5242880}
                    onClick={() => pay(current)}
                  >
                    登记已发放（凭证限 5 MB）
                  </Button>
                </>
              ) : (
                <Alert
                  message={
                    current.paused ? "账户暂停提现，请核对" : "排期当日或之后的周一可上传凭证"
                  }
                />
              ))}
            {current.paidAt && (
              <Space>
                发放登记 {localDay(current.paidAt)} · 操作人 {current.paidBy}
                <Button onClick={() => void proof(current.id)}>查看凭证</Button>
              </Space>
            )}
          </Space>
        )}
      </Modal>
      <Modal open={!!preview} onCancel={() => show("")} footer={null} title="发放凭证">
        {preview && <img style={{ width: "100%" }} src={preview} alt="转账凭证" />}
      </Modal>
      <Modal
        width={810}
        open={!!person}
        onCancel={() => view(undefined)}
        title={person?.realName + " · 押金与收益"}
        footer={null}
      >
        {person && wallet && (
          <Space direction="vertical" style={{ width: "100%" }}>
            <span>用户 ID {person.userId}</span>
            <b>
              {wallet.exitState === "paid"
                ? "已退押 " + money(wallet.deposit.refunded || 0) + " · "
                : ""}
              在账押金 {money(wallet.deposit.held)} / ¥300 实缴 {money(wallet.deposit.paid)} 单抵{" "}
              {money(wallet.deposit.earned)}
            </b>
            {wallet.receipts.map((r) => (
              <div key={r.reference}>
                {localDay(r.createdAt)} {money(r.amount)} 流水号 {r.reference} 登记人 {r.operatorId}
              </div>
            ))}
            {!wallet.exitState && wallet.deposit.held < 30000 && (
              <Space wrap>
                <InputNumber
                  precision={2}
                  min={0.01}
                  max={(30000 - wallet.deposit.held) / 100}
                  value={cash}
                  onChange={amount}
                  prefix="¥"
                />
                <Input
                  placeholder="唯一收款流水号"
                  maxLength={100}
                  value={reference}
                  onChange={(e) => ref(e.target.value)}
                />
                <Button
                  disabled={busy || !cash || !reference.trim()}
                  onClick={() =>
                    Modal.confirm({
                      title: "确认已经收到押金？",
                      content:
                        person.realName +
                        " · " +
                        money(Math.round((cash || 0) * 100)) +
                        " · " +
                        reference,
                      onOk: () =>
                        handle("/workers/" + encodeURIComponent(person.userId) + "/deposit", {
                          amount: Math.round((cash || 0) * 100),
                          reference
                        })
                    })
                  }
                >
                  登记实缴
                </Button>
              </Space>
            )}
            <b>
              未申请净额 {money(wallet.amount)} 待冲回 {money(wallet.debt)} 退款冻结 {wallet.held}{" "}
              笔
            </b>
            <Lines rows={wallet.lines} />
            {wallet.adjustments.map((r) => (
              <div key={r.orderNo}>
                {r.orderNo} {r.state === "held" ? "退款冻结" : "已冲回"} 押金 {money(r.deposit)}
                净额 {money(r.net)}
              </div>
            ))}
          </Space>
        )}
      </Modal>
    </div>
  );
}
