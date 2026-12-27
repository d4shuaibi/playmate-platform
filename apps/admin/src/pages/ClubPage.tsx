import { useDesk } from "./desk-context";
import { WorkerDesk } from "./WorkerDesk";
import { Funds, Quality } from "./Operations";
import { useCallback } from "react";
import {
  Popconfirm,
  Button,
  Card,
  Form,
  Input,
  InputNumber,
  Select,
  Space,
  Switch,
  Table,
  Tabs,
  Tag,
  message
} from "antd";
import { useState, useEffect } from "react";
import { Link } from "react-router-dom";
import { getAdminAuthSession } from "../services/auth/session";
import { clubRequest } from "../services/order/api";

const fields = [
  ["coupon", "活动券面额"],
  ["minimum", "活动券使用门槛"],
  ["days", "券有效天数"],
  ["welcome", "新人券面额"],
  ["welcomeMinimum", "新人券使用门槛"],
  ["silverBonus", "银牌每实付 1 元额外积分"],
  ["goldBonus", "金牌每实付 1 元额外积分"],
  ["pointsPerYuan", "每实付 1 元赠送积分"],
  ["exchangePoints", "兑换所需积分"],
  ["exchangeFen", "兑换券面额"],
  ["invitePoints", "首单邀请奖励积分"],
  ["inviteMinimum", "受邀人首单实付门槛"],
  ["silver", "银牌会员累计消费"],
  ["gold", "金牌会员累计消费"]
];
const money = fields
  .filter(([, label]) => !label.includes("积分") && !label.includes("天数"))
  .map(([k]) => k);
type Rules = Record<string, number | string | boolean>;
const report = (e: unknown) => message.error(e instanceof Error ? e.message : "请求失败");
function Timing() {
  const [form] = Form.useForm<Rules>();
  useEffect(() => {
    void clubRequest<Rules>("timing")
      .then((data) => form.setFieldsValue(data))
      .catch(report);
  }, [form]);
  return (
    <Card title="派单等待时间">
      <Form
        form={form}
        layout="vertical"
        onFinish={(data: Rules) =>
          void clubRequest("timing", data)
            .then(() => message.success("等待时间已更新"))
            .catch(report)
        }
      >
        {[
          ["remind", "工作台提醒打手"],
          ["staff", "客服超时队列"],
          ["replace", "老板可重选"]
        ].map(([name, label]) => (
          <Form.Item key={name} name={name} label={label + "（分钟）"} rules={[{ required: true }]}>
            <InputNumber min={1} max={120} precision={0} />
          </Form.Item>
        ))}
        <Button type="primary" htmlType="submit">
          保存时间
        </Button>
      </Form>
    </Card>
  );
}
function Settings() {
  const [form] = Form.useForm<Rules>();
  const [busy, set] = useState(false),
    [loaded, ready] = useState(false);
  useEffect(() => {
    void clubRequest<Rules>("config")
      .then((data) => {
        for (const k of money) data[k] = Number(data[k]) / 100;
        form.setFieldsValue(data);
        ready(true);
      })
      .catch(report);
  }, [form]);
  async function save(values: Rules) {
    set(true);
    try {
      const data = { ...values };
      for (const k of money) data[k] = Math.round(Number(data[k]) * 100);
      await clubRequest("config", data);
      message.success("运营规则已保存");
    } catch (e) {
      report(e);
    } finally {
      set(false);
    }
  }
  return (
    <Card title="活动规则">
      <p>
        初始关闭，数值为 0
        时不发放对应奖励。已领取的券按领取时的门槛和有效期使用，改名视为新一期活动。
      </p>
      <p>
        平台承担优惠，打手按原价结算。启用期间按结单实付累计等级和积分，退款扣回。等级仅作身份展示。
      </p>
      <Form
        form={form}
        layout="vertical"
        onFinish={(v: Rules) => void save(v)}
        disabled={!loaded || busy}
      >
        <Form.Item label="启用运营活动" name="enabled" valuePropName="checked">
          <Switch />
        </Form.Item>
        <Form.Item label="活动名称（同名每人限领一次）" name="campaign">
          <Input maxLength={32} />
        </Form.Item>
        <div className="grid grid-cols-1 gap-x-4 md:grid-cols-3">
          {fields.map(([key, label]) => (
            <Form.Item key={key} label={label + (money.includes(key) ? "（元）" : "")} name={key}>
              <InputNumber
                min={0}
                precision={money.includes(key) ? 2 : 0}
                style={{ width: "100%" }}
              />
            </Form.Item>
          ))}
        </div>
        <Button loading={busy} type="primary" htmlType="submit">
          保存配置
        </Button>
      </Form>
    </Card>
  );
}
type Ticket = {
  updatedAt: string;
  id: string;
  orderId: string;
  state: string;
  order?: { orderNo: string; serviceTitle: string; status: string };
  messages: { staff: boolean; text: string; createdAt: string }[];
};
function Tickets() {
  const { board, refresh } = useDesk();
  const [state, filter] = useState("open"),
    [rows, set] = useState<Ticket[]>([]),
    [offset, page] = useState(0),
    [draft, write] = useState<Record<string, string>>({}),
    [busy, loading] = useState(false);
  const load = useCallback(async () => {
    loading(true);
    try {
      set(await clubRequest<Ticket[]>("tickets?state=" + state + "&offset=" + offset));
    } catch (e) {
      report(e);
    } finally {
      loading(false);
    }
  }, [state, offset]);
  useEffect(() => {
    void load();
  }, [load]);
  async function send(id: string, close: boolean) {
    loading(true);
    try {
      await clubRequest("tickets", {
        id,
        text: draft[id],
        close,
        version: rows.find((t) => t.id === id)?.updatedAt
      });
      refresh();
      write((prev) => ({ ...prev, [id]: "" }));
      await load();
    } catch (e) {
      report(e);
    } finally {
      loading(false);
    }
  }
  return (
    <Space direction="vertical" style={{ width: "100%" }}>
      <Space>
        <Select
          value={state}
          disabled={busy}
          onChange={(v) => {
            filter(v);
            page(0);
          }}
          options={[
            { value: "open", label: "待处理" },
            { value: "answered", label: "已回复" },
            { value: "closed", label: "已关闭" }
          ]}
        />
        <Button onClick={() => void load()} loading={busy}>
          刷新
        </Button>
        <Button disabled={!offset || busy} onClick={() => page(offset - 20)}>
          上一页
        </Button>
        <Button disabled={rows.length < 20 || busy} onClick={() => page(offset + 20)}>
          下一页
        </Button>
      </Space>
      {!rows.length && !busy && <Card>暂无工单</Card>}
      {rows.map((t) => (
        <Card
          key={t.id}
          title={
            <>
              {t.order?.serviceTitle}{" "}
              <Tag>{board?.rows.find((x) => x.id === t.orderId)?.task?.owner || "未认领"}</Tag>
            </>
          }
          extra={
            <Link to={"/order-management/detail/" + t.orderId}>{t.order?.orderNo} · 查看订单</Link>
          }
        >
          {t.messages.map((m, i) => (
            <p key={i} style={{ overflowWrap: "anywhere" }}>
              <Tag color={m.staff ? "blue" : "purple"}>{m.staff ? "客服" : "老板"}</Tag>
              {new Date(m.createdAt).toLocaleString()} · {m.text}
            </p>
          ))}
          {t.state !== "closed" && (
            <>
              <Input.TextArea
                maxLength={500}
                onKeyDown={(e) => {
                  if (!busy && draft[t.id]?.trim() && e.ctrlKey && e.key === "Enter")
                    void send(t.id, false);
                }}
                placeholder="回复工单，退款或验收争议请在订单详情处理"
                value={draft[t.id]}
                onChange={(e) => write({ ...draft, [t.id]: e.target.value })}
              />
              <Space className="mt-3">
                <Button
                  type="primary"
                  disabled={busy || !draft[t.id]?.trim()}
                  onClick={() => void send(t.id, false)}
                >
                  回复
                </Button>
                <Popconfirm title="确认回复并关闭该工单？" onConfirm={() => void send(t.id, true)}>
                  <Button disabled={busy || !draft[t.id]?.trim()}>回复并关闭</Button>
                </Popconfirm>
              </Space>
            </>
          )}
        </Card>
      ))}
    </Space>
  );
}
type Rank = { id: string; name: string; count: number; total: number; rating?: number };
function Rankings() {
  const [month, set] = useState(new Date(Date.now() + 28800000).toISOString().slice(0, 7));
  const [data, show] = useState<{ buyers: Rank[]; workers: Rank[] }>();
  useEffect(() => {
    let active = true;
    show(undefined);
    if (month)
      void clubRequest<{ buyers: Rank[]; workers: Rank[] }>("rankings?month=" + month)
        .then((r) => {
          if (active) show(r);
        })
        .catch(report);
    return () => {
      active = false;
    };
  }, [month]);
  return (
    <>
      <Input
        type="month"
        style={{ width: 180 }}
        value={month}
        onChange={(e) => set(e.target.value)}
      />
      <p>按北京时间结单月份统计，排除退款中和已退款订单，各展示前 100 名。</p>
      {(["buyers", "workers"] as const).map((k) => (
        <Card key={k} title={k === "buyers" ? "消费榜 · 按实付金额" : "打手榜 · 按完成单量"}>
          <Table<Rank>
            rowKey="id"
            dataSource={data?.[k] ?? []}
            columns={[
              { title: "名次", render: (_, row) => (data?.[k].indexOf(row) ?? 0) + 1 },
              { title: "昵称", dataIndex: "name" },
              { title: "账号 ID", dataIndex: "id" },
              { title: "结单量", dataIndex: "count" },
              { title: "订单实付（元）", render: (_, r) => r.total.toFixed(2) },
              ...(k === "workers"
                ? [
                    {
                      title: "均分",
                      dataIndex: "rating",
                      render: (n: number | null) => n?.toFixed(1) ?? "暂无"
                    }
                  ]
                : [])
            ]}
          />
        </Card>
      ))}
    </>
  );
}
export function ClubPage() {
  const manage = getAdminAuthSession()?.profile.permissions.includes("order.write");
  return (
    <Tabs
      defaultActiveKey={new URLSearchParams(location.search).get("tab") || "tickets"}
      items={[
        { key: "tickets", label: "客服工单", children: <Tickets /> },
        { key: "desk", label: "打手服务台", children: <WorkerDesk /> },
        { key: "quality", label: "打手认证与质量", children: <Quality /> },
        ...(manage
          ? [
              { key: "funds", label: "资金与对账", children: <Funds /> },
              { key: "timing", label: "派单提醒", children: <Timing /> },
              { key: "settings", label: "福利与会员", children: <Settings /> },
              { key: "ranking", label: "经营排行榜", children: <Rankings /> }
            ]
          : [])
      ]}
    />
  );
}
