import {
  Alert,
  Button,
  Card,
  Input,
  InputNumber,
  Space,
  Table,
  Tag,
  List,
  message,
  Modal
} from "antd";
import { useEffect, useState, useCallback } from "react";
import { Link } from "react-router-dom";
import { clubRequest } from "../services/order/api";
const report = (e: unknown) => message.error(e instanceof Error ? e.message : "请求失败");
const yuan = (n: number) => "¥" + (n / 100).toFixed(2);
type Bill = { day: string; count: number; matched: number; issues: string[]; checkedAt: string };
type Summary = Record<
  | "today"
  | "unfinished"
  | "refunding"
  | "reserve"
  | "offset"
  | "returned"
  | "depositHeld"
  | "cash"
  | "waiting"
  | "approved"
  | "paid"
  | "unclaimed",
  number
> & {
  available: number | null;
  shortfall: number | null;
  asOf?: string;
  alerts: {
    id: string;
    orderNo: string;
    paymentAlert?: string;
    refundError?: string;
    refundPhase?: string;
  }[];
  broken: { id: string; reason: string }[];
  last?: Bill;
};
const metrics = [
  ["today", "今日实收"],
  ["unfinished", "未完成及异常到账"],
  ["refunding", "退款处理中"],
  ["reserve", "建议退款准备金"],
  ["cash", "累计实缴押金"],
  ["returned", "已退押金"],
  ["depositHeld", "在账押金"],
  ["offset", "单抵押金"],
  ["unclaimed", "未提收益（追偿前）"],
  ["waiting", "待审核提现"],
  ["approved", "待人工发放"],
  ["paid", "累计已发放"]
] as const;
export function Funds() {
  const [data, set] = useState<Summary>(),
    [amount, enter] = useState<number | null>(null),
    [day, choose] = useState(new Date(Date.now() - 57600000).toISOString().slice(0, 10)),
    [file, pick] = useState<File>(),
    [busy, lock] = useState(false);
  async function refresh() {
    set(await clubRequest<Summary>("funds"));
  }
  useEffect(() => {
    void refresh().catch(report);
  }, []);
  async function update(balance: boolean) {
    if (busy) return;
    try {
      lock(true);
      if (balance) {
        if (amount === null || !Number.isFinite(amount)) throw Error("请填写实际可用余额");
        await clubRequest("balance", { fen: Math.round(amount * 100) });
        enter(null);
      } else {
        if (!file || !day || file.size > 10000000)
          throw Error("请选择日期和 10 MB 内的微信 ALL 交易账单 CSV");
        const buffer = await file.arrayBuffer();
        let csv: string;
        try {
          csv = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
        } catch {
          csv = new TextDecoder("gb18030").decode(buffer);
        }
        await clubRequest("bill", { day, csv });
        pick(undefined);
      }
      await refresh();
      message.success(balance ? "余额已登记" : "已完成核对，请查看差异");
    } catch (e) {
      report(e);
    } finally {
      lock(false);
    }
  }
  return (
    <Space direction="vertical" style={{ width: "100%" }} size="large">
      <Card
        title="资金安全 · 北京时间"
        extra={<Button onClick={() => void refresh().catch(report)}>刷新</Button>}
      >
        {data && (
          <>
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit,minmax(170px,1fr))",
                gap: 16,
                marginBottom: 20
              }}
            >
              {metrics.map(([key, name]) => (
                <div key={key}>
                  {name}
                  <div style={{ fontSize: 22, fontWeight: 600 }}>{yuan(data[key])}</div>
                </div>
              ))}
            </div>
            <Alert
              showIcon
              type={data.available === null ? "warning" : data.shortfall ? "error" : "info"}
              message={
                data.available === null
                  ? "尚未登记微信可用余额"
                  : "登记余额 " +
                    yuan(data.available) +
                    " · " +
                    new Date(data.asOf!).toLocaleString() +
                    " · 准备金缺口 " +
                    yuan(data.shortfall ?? 0)
              }
              description="准备金按未完成及异常到账加退款处理中计算，同单不重复计入。余额由财务手工登记，请与商户平台核实。"
            />
            <Space style={{ marginTop: 12 }}>
              <InputNumber
                min={0}
                precision={2}
                value={amount}
                onChange={enter}
                placeholder="余额（元）"
                style={{ width: 160 }}
              />
              <Button loading={busy} onClick={() => void update(true)}>
                登记余额
              </Button>
            </Space>
          </>
        )}
      </Card>
      <Card title="微信交易账单对账">
        <p>
          按北京时间选取单日 ALL 类型原始 CSV。仅核对，不执行退款或修改订单。跨日回调需人工核查。
        </p>
        <Space wrap>
          <Input type="date" value={day} onChange={(e) => choose(e.target.value)} />
          <input type="file" accept=".csv" onChange={(e) => pick(e.target.files?.[0])} />
          <Button type="primary" disabled={!file} loading={busy} onClick={() => void update(false)}>
            导入并核对
          </Button>
        </Space>
        {data?.last && (
          <>
            <Alert
              style={{ marginTop: 12 }}
              type={data.last.issues.length ? "warning" : "success"}
              message={
                data.last.day +
                " · 账单 " +
                data.last.count +
                " 笔 · 匹配 " +
                data.last.matched +
                " 笔 · 差异 " +
                data.last.issues.length +
                " 条"
              }
            />
            <List
              dataSource={data.last.issues}
              pagination={{ pageSize: 10 }}
              renderItem={(x) => <List.Item>{x}</List.Item>}
            />
          </>
        )}
      </Card>
      <Card title="支付与退款异常（最近 100 条）">
        <List
          dataSource={data?.alerts}
          pagination={{ pageSize: 10 }}
          renderItem={(x) => (
            <List.Item>
              <Link to={"/order-management/detail/" + x.id}>{x.orderNo}</Link>{" "}
              {x.paymentAlert || x.refundError}{" "}
              {x.refundPhase === "insufficient" ? "商户余额不足" : ""}
            </List.Item>
          )}
        />
      </Card>
      <Card title="收益及提现账目异常（最多 100 条）">
        <List
          dataSource={data?.broken}
          pagination={{ pageSize: 10 }}
          renderItem={(x) => (
            <List.Item>
              {x.id} · {x.reason}
            </List.Item>
          )}
        />
      </Card>
    </Space>
  );
}
type Worker = {
  id: string;
  name: string;
  tags: string[];
  accepted: number;
  declined: number;
  total: number;
  recent: number;
  good: number | null;
  repeat: number | null;
  hours: string;
  issues: number;
};
export function Quality() {
  const [rows, set] = useState<Worker[]>([]),
    [target, edit] = useState<Worker>(),
    [tags, change] = useState(""),
    [reason, write] = useState(""),
    [offset, page] = useState(0),
    [keyword, search] = useState("");
  const load = useCallback(
    async () =>
      set(
        await clubRequest<Worker[]>(
          "quality?keyword=" + encodeURIComponent(keyword) + "&offset=" + offset
        )
      ),
    [keyword, offset]
  );
  useEffect(() => {
    void load().catch(report);
  }, [load]);
  async function save() {
    try {
      await clubRequest("certify", {
        id: target?.id,
        tags: Array.from(
          new Set(
            tags
              .split(/[，,]/)
              .map((t) => t.trim())
              .filter(Boolean)
          )
        ),
        reason
      });
      edit(undefined);
      await load();
    } catch (e) {
      report(e);
    }
  }
  return (
    <Card title="打手考核与服务质量">
      <Input.Search
        placeholder="姓名、昵称或用户编号"
        onSearch={(q) => {
          page(0);
          search(q);
        }}
        style={{ width: 320, marginBottom: 12 }}
      />
      <Table
        rowKey="id"
        pagination={false}
        dataSource={rows}
        scroll={{ x: 1040 }}
        columns={[
          { title: "打手", dataIndex: "name" },
          {
            title: "平台认证",
            render: (_, w) =>
              w.tags.map((t) => (
                <Tag color="green" key={t}>
                  {t}
                </Tag>
              ))
          },
          { title: "接单 / 拒单", render: (_, w) => w.accepted + " / " + w.declined },
          { title: "完成单", dataIndex: "total" },
          { title: "近30天完成", dataIndex: "recent" },
          { title: "近30天好评", render: (_, w) => (w.good === null ? "—" : w.good + "%") },
          { title: "回头客占比", render: (_, w) => (w.repeat === null ? "—" : w.repeat + "%") },
          { title: "有效小时", dataIndex: "hours" },
          { title: "属实投诉", dataIndex: "issues" },
          {
            title: "操作",
            render: (_, w) => (
              <Button
                onClick={() => {
                  edit(w);
                  change(w.tags.join("，"));
                  write("");
                }}
              >
                考核认证
              </Button>
            )
          }
        ]}
      />
      <p>
        好评按已评分订单 4
        星及以上计算。回头客为与该打手合作至少两次的买家。接拒单自统计启用后累计。
      </p>
      <Space>
        <Button disabled={!offset} onClick={() => page(offset - 30)}>
          上一页
        </Button>
        <Button disabled={rows.length < 30} onClick={() => page(offset + 30)}>
          下一页
        </Button>
      </Space>
      <Modal
        open={!!target}
        title={"考核认证 · " + target?.name}
        onCancel={() => edit(undefined)}
        onOk={() => void save()}
      >
        <p>仅录入核验通过的能力。逗号分隔，最多 8 项。全部清空将撤销认证。</p>
        <Input
          value={tags}
          onChange={(e) => change(e.target.value)}
          placeholder="绝密航天，语音沟通"
        />
        <Input.TextArea
          value={reason}
          onChange={(e) => write(e.target.value)}
          maxLength={200}
          placeholder="考核记录或撤销原因（内部留档）"
        />
      </Modal>
    </Card>
  );
}
export function CheckComplaint({ id, result }: { id: string; result?: boolean | null }) {
  const [valid, mark] = useState(result),
    [reason, write] = useState("");
  async function submit(value: boolean) {
    try {
      await clubRequest("verify-complaint", { id, valid: value, reason });
      mark(value);
    } catch (e) {
      report(e);
    }
  }
  return valid != null ? (
    <Tag>{valid ? "已核实属实" : "核实不成立"}</Tag>
  ) : (
    <Space wrap>
      <Input
        placeholder="核实依据，提交后不可重复"
        value={reason}
        onChange={(e) => write(e.target.value)}
        maxLength={200}
      />
      <Button disabled={!reason.trim()} onClick={() => void submit(true)}>
        核实属实
      </Button>
      <Button disabled={!reason.trim()} onClick={() => void submit(false)}>
        核实不成立
      </Button>
    </Space>
  );
}
export function TimingLog({ id }: { id: string }) {
  const [items, set] = useState<string[]>();
  return (
    <div>
      <Button
        size="small"
        onClick={() =>
          void clubRequest<
            { createdAt: string; detail: { role: string; action: string; reason?: string } }[]
          >("audit?id=" + encodeURIComponent(id))
            .then((rows) =>
              set(
                rows.map(
                  (r) =>
                    new Date(r.createdAt).toLocaleString() +
                    " · " +
                    (r.detail.role === "user" ? "老板" : "打手") +
                    " · " +
                    ({
                      request: "申请暂停",
                      confirm: "确认暂停",
                      cancel: "取消申请",
                      resume: "恢复"
                    }[r.detail.action] || "") +
                    " " +
                    (r.detail.reason || "")
                )
              )
            )
            .catch(report)
        }
      >
        查看暂停记录
      </Button>
      {items?.length === 0 ? "暂无记录" : items?.map((x, i) => <div key={i}>{x}</div>)}
    </div>
  );
}
