import { useState, useEffect, useRef, useCallback } from "react";
import {
  Alert,
  Button,
  Card,
  Drawer,
  Form,
  Input,
  InputNumber,
  Modal,
  Select,
  Space,
  Table,
  Tag,
  Typography,
  message,
  Popconfirm,
  Tabs,
  Statistic,
  Row,
  Col
} from "antd";
import { Link } from "react-router-dom";
import { clubRequest } from "../services/order/api";

const api = <T,>(path: string, body?: object) => clubRequest<T>("sales/" + path, body);
const money = (v: number) => "¥" + (v / 100).toFixed(2);
const time = (v: string) => new Date(v).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" });
const today = () => new Date(Date.now() + 28800000).toISOString().slice(0, 10);
const notice = (e: unknown) => {
  message.error(e instanceof Error ? e.message : "请求失败，请刷新核对");
};
const uid = () => Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-");
type Item = {
  id: string;
  name: string;
  titleAccent: string;
  priceFen: number;
  serviceSpecs: Record<string, string> | null;
  category: { gameName: string; gamePlatform: string; name: string };
};
type Quote = {
  id: string;
  actor: string;
  source: string;
  title: string;
  priceFen: number;
  discountFen: number;
  workerName: string;
  channel: string;
  rules: string;
  state: string;
  note: string;
  expiresAt: string;
  createdAt: string;
  reviewer: string;
  orderId: string;
  url: string;
  order?: { orderNo: string; status: string; refundStatus: string; reported: boolean };
};
type List = {
  manager: boolean;
  count: number;
  rows: Quote[];
  origin: string;
  jsapi: boolean;
  qr: boolean;
};
const states: Record<string, string> = {
  review: "待审批",
  ready: "待确认",
  rejected: "折扣驳回",
  void: "已作废",
  expired: "已过期",
  pendingPay: "待付款",
  pendingTake: "待接单",
  serving: "服务中",
  pendingDone: "待验收",
  done: "已完成",
  cancelled: "已取消",
  approved: "已退款",
  pending: "退款中"
};
const channel = (s: string) => (s === "jsapi" ? "服务号支付" : s === "code" ? "公司收款码" : s);
const label = (p: Item) =>
  [
    p.category.gameName,
    p.category.gamePlatform === "pc" ? "端游" : "手游",
    p.category.name,
    p.name,
    p.titleAccent,
    money(p.priceFen)
  ].join(" · ");
type SaleFields = {
  source: string;
  productId: string;
  worker?: string;
  discount?: number;
  channel: "jsapi" | "code";
  note?: string;
};

function NewSale({ qr, jsapi, done }: { jsapi: boolean; qr: boolean; done: () => void }) {
  const [form] = Form.useForm<SaleFields>(),
    [items, set] = useState<Item[]>([]),
    [workers, list] = useState<{ id: string; name: string }[]>([]),
    [busy, lock] = useState(false);
  const key = useRef(uid());
  const productId = Form.useWatch("productId", form),
    discount = Form.useWatch("discount", form) || 0;
  const product = items.find((x) => x.id === productId);
  useEffect(() => {
    void api<Item[]>("catalog").then(set).catch(notice);
  }, []);
  useEffect(() => {
    let current = true;
    list([]);
    form.resetFields(["worker"]);
    if (productId)
      void (async () => {
        const all: { id: string; name: string }[] = [];
        let after = "";
        for (;;) {
          const page: { items: { id: string; name: string }[]; hasMore: boolean } = await api(
            "workers?id=" + encodeURIComponent(productId) + "&after=" + encodeURIComponent(after)
          );
          if (!current) return;
          all.push(...page.items);
          if (!page.hasMore || !page.items.length) break;
          after = page.items[page.items.length - 1].id;
        }
        list(all);
      })().catch(notice);
    return () => {
      current = false;
    };
  }, [form, productId]);
  return (
    <Form
      layout="vertical"
      form={form}
      initialValues={{ channel: "jsapi", discount: 0 }}
      onFinish={(v: SaleFields) => {
        void (async () => {
          if (!product || busy) return;
          lock(true);
          try {
            const result = await api<{ state: string }>("open", {
              ...v,
              priceFen: product.priceFen,
              requestKey: key.current,
              discountFen: Math.round(discount * 100)
            });
            message.success(
              result.state === "review" ? "已提交折扣审批" : "已开单，请在列表复制专属链接"
            );
            done();
          } catch (e) {
            notice(e);
          } finally {
            lock(false);
          }
        })();
      }}
    >
      <Form.Item label="来源 / 点单群" name="source" rules={[{ required: true, whitespace: true }]}>
        <Input maxLength={80} placeholder="如 微信点单群 01" />
      </Form.Item>
      <Form.Item label="商品与平台" name="productId" rules={[{ required: true }]}>
        <Select
          showSearch
          optionFilterProp="label"
          options={items.map((p) => ({ value: p.id, label: label(p) }))}
        />
      </Form.Item>
      {product && (
        <Alert
          message={"原价 " + money(product.priceFen)}
          description={
            Object.entries(product.serviceSpecs || {})
              .map(([k, v]) => k + " " + v)
              .join(" · ") || "以商品说明为准"
          }
        />
      )}
      <Form.Item label="指定打手（选填）" name="worker">
        <Select
          placeholder="付款后由客服派单"
          allowClear
          showSearch
          optionFilterProp="label"
          options={workers.map((w) => ({ value: w.id, label: w.name }))}
        />
      </Form.Item>
      <Form.Item label="平台优惠（元）· 任何优惠都须主管审批" name="discount">
        <InputNumber
          precision={2}
          min={0}
          max={product ? (product.priceFen - 1) / 100 : undefined}
        />
      </Form.Item>
      <Form.Item label="收款方式 · 创建后不能切换" name="channel">
        <Select
          options={[
            {
              value: "jsapi",
              label: jsapi ? "首选 · 服务号 JSAPI" : "首选 · 服务号支付未开放",
              disabled: !jsapi
            },
            {
              value: "code",
              label: qr ? "备用 · 公司收款码，财务核销" : "备用 · 未启用公司收款码",
              disabled: !qr
            }
          ]}
        />
      </Form.Item>
      <Form.Item label="对客服务约定（禁止填写隐私或私人收款信息）" name="note">
        <Input.TextArea maxLength={180} showCount />
      </Form.Item>
      <Button
        htmlType="submit"
        block
        type="primary"
        loading={busy}
        disabled={!product || (!jsapi && !qr)}
      >
        {discount ? "申请折扣" : "生成专属链接"} · 应付{" "}
        {money((product?.priceFen || 0) - Math.round(discount * 100))}
      </Button>
    </Form>
  );
}
export function Sales({ finance = false }: { finance?: boolean }) {
  const [data, set] = useState<List>(),
    [open, show] = useState(false),
    [row, view] = useState<Quote>(),
    [page, turn] = useState(1),
    [state, filter] = useState(finance ? "verify" : ""),
    [q, search] = useState(""),
    [busy, lock] = useState(false);
  const version = useRef(0);
  const refresh = useCallback(async () => {
    const n = ++version.current;
    try {
      const result = await api<List>(
        "list?" + new URLSearchParams({ state, q, page: String(page) }).toString()
      );
      if (version.current === n) set(result);
    } catch (e) {
      notice(e);
    }
  }, [page, state, q]);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  const mutate = async (path: string, body: object) => {
    if (busy) return;
    lock(true);
    try {
      await api(path, body);
      message.success("操作成功");
      view(undefined);
      await refresh();
    } catch (e) {
      notice(e);
    } finally {
      lock(false);
    }
  };
  const options = [
    ["", "全部"],
    ["review", "折扣待审批"],
    ["verify", "收款码待核销"],
    ["ready", "已审批 / 原价链接"],
    ["claimed", "已建订单"]
  ];
  return (
    <Space direction="vertical" style={{ width: "100%" }}>
      <Space wrap>
        {!finance && (
          <Button type="primary" onClick={() => show(true)}>
            ＋ 客服开单
          </Button>
        )}
        <Input.Search
          allowClear
          placeholder="群名、商品、客服或完整订单号"
          style={{ width: 300 }}
          onSearch={(v) => {
            search(v.trim());
            turn(1);
          }}
        />
        <Select
          style={{ width: 175 }}
          value={state}
          onChange={(v) => {
            filter(v);
            turn(1);
          }}
          options={options.map(([value, label]) => ({ value, label }))}
        />
        <Button onClick={() => void refresh()}>刷新</Button>
      </Space>
      {data && !data.jsapi && (
        <Alert type="warning" message="服务号支付暂未开放。开单前请确认微信商户权限和支付配置。" />
      )}
      {data && !data.origin && (
        <Alert type="warning" message="尚未配置 H5_PUBLIC_ORIGIN，无法复制链接" />
      )}
      <Table<Quote>
        rowKey="id"
        size="small"
        dataSource={data?.rows}
        pagination={{
          current: page,
          pageSize: 20,
          total: data?.count,
          onChange: turn,
          showSizeChanger: false
        }}
        scroll={{ x: 1040 }}
        columns={[
          {
            title: "接待 / 来源",
            render: (_, r) => (
              <>
                {r.actor} · {r.source}
                <br />
                {time(r.createdAt)}
              </>
            )
          },
          {
            title: "商品 / 指定打手",
            render: (_, r) => (
              <>
                {r.title}
                <br />
                {r.workerName || "客服派单"}
              </>
            )
          },
          {
            title: "应收 / 优惠",
            render: (_, r) => (
              <>
                {money(r.priceFen - r.discountFen)}
                <br />
                优惠 {money(r.discountFen)}
              </>
            )
          },
          { title: "渠道", render: (_, r) => channel(r.channel) },
          {
            title: "状态 / 订单",
            render: (_, r) => (
              <>
                <Tag>
                  {r.order
                    ? ["pending", "approved"].includes(r.order.refundStatus)
                      ? states[r.order.refundStatus]
                      : r.order.status === "pendingPay" && r.channel === "code"
                        ? r.order.reported
                          ? "待财务核销"
                          : "待顾客申报"
                        : states[r.order.status]
                    : states[r.state]}
                </Tag>
                {r.order && (
                  <Link to={"/order-management/detail/" + r.orderId}>{r.order.orderNo}</Link>
                )}
              </>
            )
          },
          {
            title: "操作",
            render: (_, r) => (
              <Space wrap>
                {r.url && <Typography.Text copyable={{ text: r.url }}>复制链接</Typography.Text>}
                <Button size="small" onClick={() => view(r)}>
                  查看 / 处理
                </Button>
              </Space>
            )
          }
        ]}
      />
      <Drawer title="新建专属订单" open={open} onClose={() => show(false)} width={520}>
        {open && (
          <NewSale
            qr={!!data?.qr}
            jsapi={!!data?.jsapi}
            done={() => {
              show(false);
              turn(1);
              filter("");
              search("");
              void refresh();
            }}
          />
        )}
      </Drawer>
      <Drawer title="开单记录" width={520} open={!!row} onClose={() => view(undefined)}>
        {row && (
          <>
            <h3>
              {row.title} · 应收 {money(row.priceFen - row.discountFen)}
            </h3>
            <p>
              原价 {money(row.priceFen)} 优惠 {money(row.discountFen)} 审批人 {row.reviewer || "—"}
            </p>
            <p>
              {row.actor} · {row.source} · {channel(row.channel)} · {row.workerName || "客服派单"}
            </p>
            <p style={{ whiteSpace: "pre-wrap" }}>{row.rules}</p>
            <p>{row.note}</p>
            {row.url && (
              <Alert
                message={"请私发给本人，确认有效期至 " + time(row.expiresAt)}
                description={
                  <Typography.Paragraph copyable style={{ overflowWrap: "anywhere" }}>
                    {row.url}
                  </Typography.Paragraph>
                }
              />
            )}
            <Space wrap>
              {data?.manager &&
                row.state === "review" &&
                ["approve", "reject"].map((a) => (
                  <Popconfirm
                    key={a}
                    title="确认此审批结果？"
                    onConfirm={() => void mutate("review", { id: row.id, action: a })}
                  >
                    <Button loading={busy}>{a === "approve" ? "批准优惠" : "驳回"}</Button>
                  </Popconfirm>
                ))}
              {["review", "ready"].includes(row.state) && (
                <Popconfirm
                  title="原链接将立即失效"
                  onConfirm={() => void mutate("review", { id: row.id, action: "cancel" })}
                >
                  <Button danger>作废</Button>
                </Popconfirm>
              )}
            </Space>
            {row.channel === "code" && row.order?.status === "pendingPay" && data?.manager && (
              <>
                <Alert
                  type="warning"
                  message={
                    row.order.reported
                      ? "对照公司商户账单，核实付款人、订单、金额与时间。禁止仅凭截图核销。"
                      : "等待顾客在原链接提交微信交易单号"
                  }
                />
                {row.order.reported && (
                  <Form
                    layout="vertical"
                    key={row.id}
                    onFinish={(v: { trade: string; tx: string }) =>
                      Modal.confirm({
                        title: "确认已核对公司商户原始账单？",
                        content: row.order?.orderNo + " · " + money(row.priceFen - row.discountFen),
                        onOk: () => mutate("verify", { ...v, id: row.orderId })
                      })
                    }
                  >
                    <Form.Item name="trade" label="商户订单号" rules={[{ required: true }]}>
                      <Input maxLength={32} />
                    </Form.Item>
                    <Form.Item name="tx" label="微信支付交易单号" rules={[{ required: true }]}>
                      <Input maxLength={40} />
                    </Form.Item>
                    <Button type="primary" loading={busy} htmlType="submit">
                      向微信查单并核销
                    </Button>
                  </Form>
                )}
              </>
            )}
          </>
        )}
      </Drawer>
    </Space>
  );
}
type Figures = {
  income: number;
  refund: number;
  net: number;
  earned: number;
  worker: number;
  fee: number;
  staff: number;
  other: number;
  profit: number;
  margin: number;
};
type Report = {
  summary: Figures;
  wallet: { available: number | null; required: number; free: number | null; asOf?: string };
  orders: (Figures & {
    id: string;
    orderNo: string;
    actor: string;
    source: string;
    serviceTitle: string;
    cashier?: string;
    dispatchBy?: string;
    refundBy?: string;
    merchantTradeNo?: string;
    wxTransactionId?: string;
    discountFen: number;
    status: string;
  })[];
  events: (Figures & {
    at: string;
    kind: string;
    ref: string;
    channel: string;
    orderNo: string;
    actor: string;
  })[];
  employees: {
    actor: string;
    quotes: number;
    confirmed: number;
    buyers: number;
    paid: number;
    refunds: number;
    income: number;
    refund: number;
  }[];
  costs: {
    id: string;
    kind: string;
    actor: string;
    orderId?: string;
    memo: string;
    fen: number;
    day: string;
    reversalOf?: string;
  }[];
};
const fields: [keyof Figures, string][] = [
  ["income", "收款"],
  ["refund", "成功退款"],
  ["net", "净收款"],
  ["earned", "确认收入"],
  ["worker", "打手所得"],
  ["margin", "平台毛收入"],
  ["fee", "支付手续费"],
  ["staff", "客服成本"],
  ["other", "运营支出"],
  ["profit", "税前估算利润"]
];
function CompanyCode() {
  const [src, set] = useState(""),
    [who, author] = useState(""),
    [busy, lock] = useState(false);
  const load = useCallback(() => {
    void api<{ image: string; actor: string; updatedAt: string } | null>("qr")
      .then((r) => {
        set(r?.image || "");
        author(r ? r.actor + " · " + time(r.updatedAt) : "未设置");
      })
      .catch(notice);
  }, []);
  useEffect(load, [load]);
  async function save(image: string) {
    lock(true);
    try {
      await api("qr", { image });
      message.success("已保存");
      load();
    } catch (e) {
      notice(e);
    } finally {
      lock(false);
    }
  }
  return (
    <Space direction="vertical">
      <Alert
        type="warning"
        message="仅使用本公司已获准的商户收款码。请先验证商户号和查单能力，禁止上传个人收款码。替换前核清待核销订单。"
      />
      <p>当前登记 {who}</p>
      <input
        type="file"
        accept="image/jpeg,image/png"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          if (file.size > 250 * 1024) {
            message.error("图片需小于 250KB");
            return;
          }
          const reader = new FileReader();
          reader.onload = () => {
            if (typeof reader.result === "string") set(reader.result);
          };
          reader.readAsDataURL(file);
        }}
      />
      {src && <img src={src} width={220} alt="收款码预览" />}
      <Space>
        <Popconfirm title="已核对为本公司商户收款码？" onConfirm={() => void save(src)}>
          <Button type="primary" loading={busy} disabled={!src}>
            保存公司码
          </Button>
        </Popconfirm>
        <Popconfirm title="停止展示公司收款码？" onConfirm={() => void save("")}>
          <Button danger>移除</Button>
        </Popconfirm>
      </Space>
    </Space>
  );
}
export function TradeFinance() {
  const [data, show] = useState<Report>(),
    [from, start] = useState(today()),
    [to, end] = useState(today()),
    [busy, lock] = useState(false),
    [drawer, open] = useState(false),
    [form] = Form.useForm();
  const key = useRef(uid()),
    seq = useRef(0);
  const load = useCallback(async () => {
    const n = ++seq.current;
    show(undefined);
    if (!from || !to || from > to) return;
    try {
      const result = await api<Report>("report?from=" + from + "&to=" + to);
      if (n === seq.current) show(result);
    } catch (e) {
      notice(e);
    }
  }, [from, to]);
  useEffect(() => {
    void load();
  }, [load]);
  async function post(body: object) {
    if (busy) return;
    lock(true);
    try {
      await api("cost", body);
      message.success("已记账");
      open(false);
      form.resetFields();
      await load();
    } catch (e) {
      notice(e);
    } finally {
      lock(false);
    }
  }
  const columns = fields.map(([dataIndex, title]) => ({
    dataIndex,
    title,
    render: money,
    width: 126
  }));
  const w = data?.wallet;
  return (
    <Card
      title="经营与收款"
      extra={
        <Button
          type="primary"
          onClick={() => {
            key.current = uid();
            open(true);
          }}
        >
          登记支出
        </Button>
      }
    >
      <Space wrap style={{ marginBottom: 16 }}>
        <input
          type="date"
          aria-label="起始日期"
          value={from}
          onChange={(e) => start(e.target.value)}
        />
        至
        <input type="date" aria-label="结束日期" value={to} onChange={(e) => end(e.target.value)} />
        {["今天", "近7天", "本月", "本年"].map((n, i) => (
          <Button
            key={n}
            onClick={() => {
              const t = today();
              start(
                [
                  t,
                  new Date(+new Date(t) - 6 * 86400000).toISOString().slice(0, 10),
                  t.slice(0, 7) + "-01",
                  t.slice(0, 4) + "-01-01"
                ][i]
              );
              end(t);
            }}
          >
            {n}
          </Button>
        ))}
        <Button onClick={() => void load()}>刷新</Button>
      </Space>
      {from > to && <Alert message="起始日期不能晚于结束日期" />}
      {data && (
        <>
          <Row gutter={[16, 12]}>
            {fields.map(([k, title]) => (
              <Col xs={12} lg={6} key={k}>
                <Statistic title={title} value={money(data.summary[k])} />
              </Col>
            ))}
          </Row>
          <p>
            北京时间 ·
            收款、退款按实际交易日，结单确认实收收入，退款冲回已确认收入与打手所得。费用按登记日期扣除，未登记不计入，未分配费用仅影响总利润。订单行是所选期间变动。
          </p>
          <Alert
            type={w?.free == null || w.free < 0 ? "warning" : "info"}
            message={
              w?.free == null
                ? "请先登记微信可用余额"
                : "当前可支配估算 " +
                  money(w.free) +
                  " 预留 " +
                  money(w.required) +
                  " 余额登记于 " +
                  time(w.asOf!)
            }
            description="按最近一次登记余额，扣除未履约、待退款、待提现和持有押金，排除待退款单重复单抵。未含未登记债务，不代表可安全提现。"
          />
        </>
      )}
      <Tabs
        items={[
          {
            key: "events",
            label: "收款与资金流水",
            children: (
              <Table<Report["events"][number]>
                size="small"
                scroll={{ x: 1750 }}
                rowKey={(e) => [e.at, e.kind, e.orderNo, e.ref].join("-")}
                dataSource={data?.events}
                columns={[
                  { title: "发生时间", dataIndex: "at", render: time },
                  { title: "事项", dataIndex: "kind" },
                  { title: "订单号", dataIndex: "orderNo" },
                  { title: "渠道", dataIndex: "channel", render: channel },
                  { title: "流水号 / 摘要", dataIndex: "ref" },
                  ...columns.filter((c) => !["net", "profit", "margin"].includes(c.dataIndex))
                ]}
              />
            )
          },
          {
            key: "profit",
            label: "订单利润",
            children: (
              <Table<Report["orders"][number]>
                size="small"
                rowKey="id"
                dataSource={data?.orders}
                scroll={{ x: 2400 }}
                columns={[
                  {
                    title: "订单号",
                    fixed: "left",
                    width: 210,
                    render: (_, r) => (
                      <Link to={"/order-management/detail/" + r.id}>{r.orderNo}</Link>
                    )
                  },
                  { title: "商品", dataIndex: "serviceTitle" },
                  { title: "状态", dataIndex: "status", render: (s: string) => states[s] },
                  { title: "平台优惠", dataIndex: "discountFen", render: money },
                  ...columns,
                  { title: "接待", dataIndex: "actor" },
                  { title: "派单", dataIndex: "dispatchBy" },
                  { title: "售后", dataIndex: "refundBy" },
                  { title: "核销", dataIndex: "cashier" },
                  { title: "商户订单号", render: (_, r) => r.merchantTradeNo || r.id },
                  { title: "微信流水", dataIndex: "wxTransactionId" }
                ]}
              />
            )
          },
          {
            key: "staff",
            label: "客服业绩",
            children: (
              <>
                <p>
                  开单按创建日，确认量为这批报价中已转订单数，成交与退款按各自发生日计入原接待人。
                </p>
                <Table<Report["employees"][number]>
                  size="small"
                  rowKey="actor"
                  dataSource={data?.employees}
                  columns={[
                    { title: "开单人", dataIndex: "actor" },
                    { title: "开单量", dataIndex: "quotes" },
                    { title: "已确认", dataIndex: "confirmed" },
                    { title: "成交人数", dataIndex: "buyers" },
                    { title: "成交单", dataIndex: "paid" },
                    { title: "退款单", dataIndex: "refunds" },
                    ...columns.slice(0, 2),
                    { title: "净成交", render: (_, r) => money(r.income - r.refund) }
                  ]}
                />
              </>
            )
          },
          {
            key: "cost",
            label: "成本支出",
            children: (
              <Table<Report["costs"][number]>
                size="small"
                rowKey="id"
                dataSource={data?.costs}
                columns={[
                  { title: "日期", dataIndex: "day" },
                  { title: "项目", dataIndex: "kind" },
                  { title: "金额", dataIndex: "fen", render: money },
                  { title: "摘要", dataIndex: "memo" },
                  {
                    title: "订单",
                    render: (_, x) =>
                      data?.orders.find((o) => o.id === x.orderId)?.orderNo || "公共支出"
                  },
                  { title: "经手人", dataIndex: "actor" },
                  {
                    title: "更正",
                    render: (_, x) =>
                      x.reversalOf ? (
                        "冲销记录"
                      ) : (
                        <Popconfirm
                          title="今天登记一笔反向记录？原记录保留。"
                          onConfirm={() =>
                            void post({
                              requestKey: "reverse_" + x.id,
                              day: today(),
                              reverse: x.id,
                              memo: "冲销 " + x.id
                            })
                          }
                        >
                          <Button size="small">冲销</Button>
                        </Popconfirm>
                      )
                  }
                ]}
              />
            )
          },
          { key: "verify", label: "核销与折扣审批", children: <Sales finance /> },
          { key: "code", label: "公司收款码", children: <CompanyCode /> }
        ]}
      />
      <Drawer title="登记实际费用" open={drawer} onClose={() => open(false)}>
        <Form
          form={form}
          layout="vertical"
          initialValues={{ day: today(), kind: "客服成本" }}
          onFinish={(v: {
            amount: number;
            day: string;
            kind: string;
            orderNo?: string;
            memo: string;
          }) => void post({ ...v, requestKey: key.current, fen: Math.round(v.amount * 100) })}
        >
          <Form.Item label="发生日期" name="day" rules={[{ required: true }]}>
            <Input type="date" max={today()} />
          </Form.Item>
          <Form.Item name="kind" label="类型">
            <Select options={["客服成本", "支付手续费", "运营支出"].map((value) => ({ value }))} />
          </Form.Item>
          <Form.Item name="amount" label="金额（元）" rules={[{ required: true }]}>
            <InputNumber precision={2} min={0.01} />
          </Form.Item>
          <Form.Item name="orderNo" label="关联订单号（选填）">
            <Input />
          </Form.Item>
          <Form.Item name="memo" label="费用摘要 / 凭证编号" rules={[{ required: true }]}>
            <Input maxLength={300} />
          </Form.Item>
          <Button type="primary" htmlType="submit" loading={busy}>
            登记
          </Button>
        </Form>
      </Drawer>
    </Card>
  );
}
