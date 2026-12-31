import { Waves } from "../../ConsoleBrand";
import {
  WalletOutlined,
  RiseOutlined,
  RollbackOutlined,
  UserAddOutlined,
  ShoppingCartOutlined,
  CreditCardOutlined,
  TeamOutlined,
  UsergroupAddOutlined
} from "@ant-design/icons";
import type { ApiEnvelope } from "../../services/auth/types";
import { useEffect, useState } from "react";
import { InputNumber, Alert, Button, Spin, Tooltip } from "antd";
import { ReloadOutlined, ArrowRightOutlined } from "@ant-design/icons";
import { Link } from "react-router-dom";
import { appEnv } from "../../config/env";
import { getValidAdminAccessToken } from "../../services/auth/token";
import "./overview.css";

type Metrics = Record<string, number>;
const series = {
  gross: "支付流水",
  refunds: "成功退款",
  ordersCount: "下单量",
  registrations: "新增用户"
};
type Key = keyof typeof series;
type Data = {
  current: Metrics;
  previous: Metrics;
  totals: Metrics;
  unit: "hour" | "day" | "month";
  asOf: string;
  priorFrom: string;
  priorTo: string;
  trend: ({ label: string } & Record<Key, number>)[];
  top: { title: string; gross: number; payments: number }[];
};
const date = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const today = () => date(Date.now() + 28800000);
const money = (n: number) =>
  "¥" + n.toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const percent = (n: number, d: number) => (d ? ((100 * n) / d).toFixed(1) + "%" : "—");
const clock = (iso: string) => new Date(Date.parse(iso) + 28800000).toISOString().slice(11, 19);
function period(mode: string, value: string) {
  const d = new Date(value + "T00:00:00Z");
  const y = d.getUTCFullYear(),
    m = d.getUTCMonth();
  let first = +d,
    last = +d;
  if (mode === "周") {
    first -= ((d.getUTCDay() + 6) % 7) * 86400000;
    last = first + 6 * 86400000;
  }
  if (mode === "月") {
    first = Date.UTC(y, m, 1);
    last = Date.UTC(y, m + 1, 0);
  }
  if (mode === "年") {
    first = Date.UTC(y, 0, 1);
    last = Date.UTC(y, 11, 31);
  }
  return { from: date(first), to: date(Math.min(last, Date.parse(today()))) };
}
function Trend({ data }: { data: Data }) {
  const [key, set] = useState<Key>("gross");
  const moneySeries = key === "gross" || key === "refunds";
  const points = data.trend;
  const max = Math.max(...points.map((p) => p[key]));
  const step = Math.max(1, Math.ceil(points.length / 8));
  const format = (n: number) => (moneySeries ? money(n) : String(n));
  return (
    <section className="ov-panel">
      <div className="ov-between">
        <h2>经营趋势</h2>
        <div className="ov-switch">
          {(Object.keys(series) as Key[]).map((k) => (
            <button key={k} aria-pressed={key === k} onClick={() => set(k)}>
              {series[k]}
            </button>
          ))}
        </div>
      </div>
      <div className="ov-caption">
        按{{ hour: "小时", day: "日", month: "月" }[data.unit]}统计 · 峰值 {format(max)}
      </div>
      <div className="ov-plot">
        {points.map((p, i) => {
          const label =
            data.unit === "hour"
              ? p.label.slice(-2) + ":00"
              : data.unit === "day"
                ? p.label.slice(5)
                : p.label;
          const tip =
            p.label.replace("T", " ") +
            (data.unit === "hour" ? ":00" : "") +
            " · " +
            format(p[key]);
          return (
            <Tooltip title={tip} key={p.label}>
              <div className="ov-column" tabIndex={0} aria-label={tip}>
                <i
                  style={{
                    height: max && p[key] ? Math.max(1, (p[key] / max) * 100) + "%" : 0,
                    background:
                      key === "refunds"
                        ? "#e88150"
                        : key === "registrations"
                          ? "#0d9488"
                          : "linear-gradient(#9182ff,#6150e6)"
                  }}
                />
                {i % step === 0 && <span>{label}</span>}
              </div>
            </Tooltip>
          );
        })}
        {!max && <div className="ov-empty">该时段暂无{series[key]}</div>}
      </div>
    </section>
  );
}
function Report({ data }: { data: Data }) {
  const { current: c, previous: p, totals: t } = data;
  const [balance, setBalance] = useState<number | null>(null);
  const gap = balance === null ? null : Math.max(0, Math.round((t.reserve - balance) * 100) / 100);
  const cards = [
    ["gross", "支付流水"],
    ["net", "净流水"],
    ["refunds", "成功退款"],
    ["registrations", "新增用户"],
    ["ordersCount", "下单量"],
    ["payments", "支付单量"],
    ["buyers", "付费人数"],
    ["workers", "新增打手"]
  ];
  const facts = [
    ["平均每笔支付", c.payments ? money(c.gross / c.payments) : "—"],
    ["下单支付率", percent(c.converted, c.ordersCount)],
    ["已完成订单", c.completed],
    ["取消单（不含退款）", c.cancelled],
    ["退款成功单量", c.refundedCount],
    ["投诉订单", c.complaints],
    ["评价数量", c.reviews],
    ["平均评分", c.reviews ? c.rating.toFixed(2) + " / 5" : "—"]
  ];
  return (
    <>
      <div className="ov-lifetime">
        <Waves />
        {[
          ["累计支付流水", money(t.gross)],
          ["累计成功退款", money(t.refunds)],
          ["累计净流水", money(t.gross - t.refunds)],
          ["累计注册用户", t.users],
          ["可用打手", t.activeWorkers]
        ].map(([name, value]) => (
          <div key={name}>
            {name}
            <strong>{value}</strong>
          </div>
        ))}
      </div>
      <div className="ov-between">
        <h2>时段表现</h2>
        <span className="ov-caption">
          对比 {data.priorFrom} 至 {data.priorTo} 同等时长 · 更新于 {clock(data.asOf)}
        </span>
      </div>
      <div className="ov-cards">
        {cards.map(([key, name], i) => {
          const diff = c[key] - p[key];
          const format = i < 3 ? money : (n: number) => n.toLocaleString();
          return (
            <div key={key} className="ov-panel">
              <span className="ld-metric" aria-hidden="true">
                {
                  [
                    <WalletOutlined />,
                    <RiseOutlined />,
                    <RollbackOutlined />,
                    <UserAddOutlined />,
                    <ShoppingCartOutlined />,
                    <CreditCardOutlined />,
                    <TeamOutlined />,
                    <UsergroupAddOutlined />
                  ][i]
                }
              </span>
              {name}
              <strong>{format(c[key])}</strong>
              <span className="ov-caption">
                较前期{" "}
                <b
                  style={{
                    color:
                      diff === 0
                        ? "#64748b"
                        : diff > 0 !== (key === "refunds")
                          ? "#07816b"
                          : "#c65732"
                  }}
                >
                  {diff === 0 ? "持平" : (diff > 0 ? "+" : "−") + format(Math.abs(diff))}
                </b>
              </span>
            </div>
          );
        })}
      </div>
      {c.legacyPaid + c.legacyRefunds + p.legacyPaid + p.legacyRefunds > 0 && (
        <Alert
          type="warning"
          showIcon
          message={`历史数据缺少入账时间，已按下单日归集。本期涉及 ${c.legacyPaid} 笔支付、${c.legacyRefunds} 笔退款，对比期涉及 ${p.legacyPaid + p.legacyRefunds} 笔收支。`}
        />
      )}
      <div className="ov-main">
        <Trend data={data} />
        <section className="ov-panel">
          <h2>商品支付排行</h2>
          <div className="ov-caption">按时段内支付金额排序 · 前五名</div>
          {data.top.map((r, i) => (
            <div key={i} className="ov-row">
              <em>{i + 1}</em>
              <span title={r.title}>{r.title}</span>
              <small>{r.payments} 单</small>
              <b>{money(r.gross)}</b>
            </div>
          ))}
          {!data.top.length && <p className="ov-muted">该时段暂无支付订单</p>}
        </section>
      </div>
      <div className="ov-main">
        <section className="ov-panel">
          <h2>交易与服务质量</h2>
          <div className="ov-facts">
            {facts.map(([k, v]) => (
              <div key={k}>
                {k}
                <strong>{v}</strong>
              </div>
            ))}
          </div>
        </section>
        <section className="ov-panel">
          <div className="ov-between">
            <h2>当前订单跟进</h2>
            <Link to="/order-management">
              订单管理 <ArrowRightOutlined />
            </Link>
          </div>
          <div className="ov-caption">全店实时状态 · 不受日期筛选影响</div>
          <div className="ov-row">
            待审核退款<b>{t.reviewRefunds} 单</b>
          </div>
          <div className="ov-row">
            全部待退款
            <b>
              {t.pendingRefunds} 单 · {money(t.pendingAmount)}
            </b>
          </div>
          <div className="ov-row">
            余额不足
            <b style={{ color: t.lowFunds ? "#bf3122" : undefined }}>
              {t.lowFunds} 单 · {money(t.lowAmount)}
            </b>
          </div>
          <div className="ov-row">
            需人工核对（含重试已停止）<b>{t.manualRefunds} 单</b>
          </div>
          <div className="ov-row">
            截至下个发放日待付打手（含逾期）<b>{money(t.payoutDue)}</b>
          </div>
          {(t.lowFunds > 0 || t.manualRefunds > 0) && (
            <Alert
              type="warning"
              showIcon
              message="请前往订单管理 → 退款跟进，核对原单并及时补款。"
            />
          )}
          <div className="ov-row">
            建议至少留存<b>{money(t.reserve)}</b>
          </div>
          <div className="ov-caption">
            按未结单实付及全部待退款去重计算。另有近 365 天已结单金额 {money(t.completedExposure)}{" "}
            可能发生售后。仅供核对，无法锁定微信商户资金。
          </div>
          <InputNumber
            style={{ width: "100%" }}
            min={0}
            precision={2}
            placeholder="手填微信可用于退款的余额（元）"
            value={balance}
            onChange={setBalance}
          />
          {gap !== null && (
            <div className="ov-row">
              按填写余额估算留存缺口<b>{money(gap)}</b>
            </div>
          )}
          <div className="ov-row">
            待派单<b>{t.unassigned} 单</b>
          </div>
          <div className="ov-row">
            服务中 / 待结单
            <b>
              {t.serving} / {t.awaiting} 单
            </b>
          </div>
          <div className="ov-row">
            未解决投诉<b>{t.unresolved} 单</b>
          </div>
        </section>
      </div>
      <div className="ov-caption">
        支付和退款按系统确认时间统计，净流水为支付减成功退款，未扣除分成或成本。付费人数按用户去重。支付率、完成、取消、投诉和评价按时段内创建订单的当前状态计算。新增用户按注册时间统计，不含管理员。
      </div>
    </>
  );
}
export function OverviewPage() {
  const [mode, setMode] = useState("日"),
    [anchor, setAnchor] = useState(today);
  const [draft, setDraft] = useState({ from: today(), to: today() });
  const [range, setRange] = useState(draft);
  const [data, setData] = useState<Data>(),
    [error, setError] = useState("");
  const [reload, refresh] = useState(0);
  const select = (m: string, value: string) => {
    setMode(m);
    if (value) {
      setAnchor(value);
      const next = period(m, value);
      setRange(next);
      setDraft(next);
    }
  };
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setData(undefined);
    setError("");
    void (async () => {
      try {
        const token = await getValidAdminAccessToken();
        const res = await fetch(
          appEnv.apiBaseUrl + "/overview?" + new URLSearchParams(range).toString(),
          {
            signal,
            headers: { Authorization: "Bearer " + token }
          }
        );
        const body = (await res.json()) as ApiEnvelope<Data>;
        if (!res.ok || body.code !== 0 || !body.data)
          throw new Error(body.message || "加载经营数据失败");
        if (!signal.aborted) setData(body.data);
      } catch (e) {
        if (!signal.aborted) setError(e instanceof Error ? e.message : "请求失败");
      }
    })();
    return () => controller.abort();
  }, [range, reload]);
  const valid =
    draft.from &&
    draft.to &&
    draft.from >= "2000-01-01" &&
    draft.to >= draft.from &&
    draft.to <= today() &&
    Date.parse(draft.to) - Date.parse(draft.from) <= 365 * 86400000;
  return (
    <div className="ov">
      <div className="ov-between">
        <div>
          <h1>经营总览</h1>
          <div className="ov-caption">
            {range.from} 至 {range.to} · 北京时间
          </div>
        </div>
        <Button icon={<ReloadOutlined />} onClick={() => refresh((n) => n + 1)}>
          刷新
        </Button>
      </div>
      <div className="ov-filter">
        <div className="ov-switch">
          {["日", "周", "月", "年", "自定义"].map((m) => (
            <button
              key={m}
              aria-pressed={mode === m}
              onClick={() => (m === "自定义" ? setMode(m) : select(m, anchor))}
            >
              {m}
            </button>
          ))}
        </div>
        {mode === "自定义" ? (
          <>
            {(["from", "to"] as const).map((k) => (
              <input
                key={k}
                type="date"
                aria-label={k === "from" ? "开始日期" : "结束日期"}
                min="2000-01-01"
                max={today()}
                value={draft[k]}
                onChange={(e) => setDraft({ ...draft, [k]: e.target.value })}
              />
            ))}
            <Button disabled={!valid} onClick={() => setRange(draft)}>
              查询
            </Button>
            {!valid && <small>请选择有效范围，最长 366 天</small>}
          </>
        ) : (
          <>
            <input
              aria-label="选择统计日期"
              type="date"
              min="2000-01-01"
              max={today()}
              value={anchor}
              onChange={(e) => {
                if (e.target.validity.valid && e.target.value) select(mode, e.target.value);
              }}
            />
            <small>{mode === "日" ? "选择任意一天" : "按所选日期所在自然" + mode + "统计"}</small>
          </>
        )}
        <Button type="link" onClick={() => select("日", today())}>
          今天
        </Button>
      </div>
      {error ? (
        <Alert
          type="error"
          showIcon
          message={error}
          action={<Button onClick={() => refresh((n) => n + 1)}>重试</Button>}
        />
      ) : data ? (
        <Report data={data} />
      ) : (
        <Spin className="p-16" />
      )}
    </div>
  );
}
