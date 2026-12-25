import { useWorkerRefresh } from "../../hooks/useWorkerRefresh";
import { View, Text, Button } from "@tarojs/components";
import Taro, { useDidShow } from "@tarojs/taro";
import { useState, useRef } from "react";
import { request } from "../../services/http";
import { getRole } from "../../utils/role";
import "./index.scss";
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
  deposit: { paid: number; earned: number; held: number; target: number };
  receipts: { amount: number; createdAt: string; reference?: string; operatorId?: string }[];
  version: string;
  lines: Line[];
  amount: number;
  recovering: boolean;
  blocked: boolean;
  frozen?: boolean;
  exitState?: string;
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

function Breakdown({ rows }: { rows: Line[] }) {
  return (
    <>
      {rows.map((row) => (
        <View className="wdRow" key={row.orderNo}>
          <View className="wdPair">
            <Text>{row.title}</Text>
            <Text className="wdNet">{money(row.net)}</Text>
          </View>
          <View className="wdNote">
            {row.orderNo} · {gradeName(row.grade)}档
          </View>
          <View className="wdNote">
            结算基数 {money(row.gross)} 平台抽成 {row.feePct}% −{money(row.fee)}
          </View>
          <View className="wdNote">
            打手所得 {money(row.gross - row.fee)} 抵押金 −{money(row.deposit)}
          </View>
        </View>
      ))}
    </>
  );
}
export default function Withdraw() {
  const [wallet, set] = useState<Wallet | null>(null),
    [error, fail] = useState(""),
    [busy, saving] = useState(false),
    [expanded, open] = useState("");
  const lock = useRef(false);
  const seq = useRef(0);
  const load = async (silent = false) => {
    if (silent && lock.current) return false;
    const n = ++seq.current;
    fail("");
    try {
      const result = await request<Wallet>("/api/mini/earnings");
      if (n === seq.current) set(result.data);
    } catch (e) {
      if (silent || n !== seq.current) return false;
      set(null);
      fail(e instanceof Error ? e.message : "加载失败");
      return false;
    }
  };
  useDidShow(() => {
    if (getRole() !== "worker") {
      set(null);
      void Taro.switchTab({ url: "/pages/me/index" });
      return;
    }
  });
  useWorkerRefresh(load);
  if (getRole() !== "worker") return null;
  if (!wallet)
    return (
      <View className="wd" onClick={() => void load()}>
        {error ? error + " · 点击重试" : "正在核对订单…"}
      </View>
    );
  const { deposit, amount, lines, requests } = wallet;
  const submit = async () => {
    if (getRole() !== "worker" || lock.current || !amount || wallet.blocked) return;
    lock.current = true;
    saving(true);
    try {
      const modal = await Taro.showModal({
        title: "确认申请提现",
        content:
          "已核对 " +
          lines.length +
          " 笔订单，申请 " +
          money(amount) +
          "。提交后锁定这笔收益，审核通过后的下一个周一由财务发放。",
        confirmText: "确认申请"
      });
      if (!modal.confirm || getRole() !== "worker") return;
      await request("/api/mini/earnings", { method: "POST", body: { version: wallet.version } });
      void Taro.showToast({ title: "已提交审核", icon: "success" });
      await load();
    } catch (e) {
      await load();
      void Taro.showToast({
        title: e instanceof Error ? e.message : "请刷新确认申请状态",
        icon: "none"
      });
    } finally {
      saving(false);
      lock.current = false;
    }
  };
  return (
    <View className="wd">
      <View className="wdHero">
        <View className="wdPair">
          <Text>{wallet.blocked ? "暂不可提现" : "可提现余额"}</Text>
          <Text>
            {gradeName(wallet.grade)}档 · 平台抽成 {wallet.grade === "top" ? 15 : 20}%
          </Text>
        </View>
        <View className="wdMoney">{money(wallet.blocked ? 0 : amount)}</View>
        <View className="wdNote">
          {wallet.disabled
            ? "打手已禁用，历史收益仍可核对，请联系平台。"
            : wallet.frozen
              ? "账户提现暂停，请查看消息"
              : wallet.exitState === "payable"
                ? "财务正在退押"
                : wallet.held
                  ? "仅争议订单冻结，未发放的关联申请已作废，其余可重新申请。"
                  : wallet.recovering
                    ? "上笔提现正在抵扣退款，发放或驳回后可再次申请。"
                    : "审核通过后的下一个周一由财务发放。若今天通过，排期为 " +
                      wallet.expectedDay +
                      "。"}
        </View>
      </View>
      <View className="wdBox">
        <View className="wdPair">
          <Text>押金进度</Text>
          <Text>{money(deposit.held)} / ¥300</Text>
        </View>
        <View className="wdTrack">
          <View style={{ width: (deposit.held / deposit.target) * 100 + "%" }} />
        </View>
        <View className="wdNote">
          实缴 {money(deposit.paid)} 订单抵扣 {money(deposit.earned)} 还差{" "}
          {money(deposit.target - deposit.held)}
        </View>
        {wallet.receipts.map((r, i) => (
          <View className="wdNote" key={i}>
            {localDay(r.createdAt)} 实缴 +{money(r.amount)}
          </View>
        ))}
      </View>
      <View className="wdBox">
        <View className="wdPair">
          <Text>本次核对</Text>
          <Text>{lines.length} 笔</Text>
        </View>
        <View className="wdNote">
          按接单时档位计算。结算基数减平台抽成、押金抵扣后为单笔可提金额。
        </View>
        {!lines.length && <View className="wdNote">暂无新的已结单收益</View>}
        <Breakdown rows={lines} />
        {wallet.debt > 0 && (
          <View className="wdNote">
            已发放订单退款待冲回 {money(wallet.debt)}，本次扣回 {money(wallet.recovery)}
          </View>
        )}
        <View className="wdRow wdPair">
          <Text>明细合计</Text>
          <Text>{money(amount)}</Text>
        </View>
        <Button
          className="wdButton"
          loading={busy}
          disabled={wallet.blocked || busy || amount <= 0}
          onClick={() => void submit()}
        >
          我已核对，申请提现
        </Button>
      </View>
      {wallet.adjustments.length > 0 && (
        <View className="wdBox">
          退款记录
          {wallet.adjustments.map((r) => (
            <View className="wdRow" key={r.orderNo}>
              {r.orderNo} · {r.state === "held" ? "退款冻结" : "已冲回"}
              <View className="wdNote">
                押金 {money(r.deposit)} 收益 {money(r.net)}
              </View>
            </View>
          ))}
        </View>
      )}
      <View className="wdBox">
        提现记录
        {!requests.length && <View className="wdNote">暂无申请</View>}
        {requests.map((r) => (
          <View className="wdRow" key={r.id} onClick={() => open(expanded === r.id ? "" : r.id)}>
            <View className="wdPair">
              <Text>
                {money(r.amount)} · {states[r.status]}
              </Text>
              <Text>{expanded === r.id ? "收起" : "查看明细"}</Text>
            </View>
            <View className="wdNote">
              {localDay(r.createdAt)} 申请{" "}
              {r.paidAt
                ? " · " + localDay(r.paidAt) + " 发放"
                : r.status === "approved"
                  ? " · " + (wallet.frozen ? "暂缓发放" : r.scheduledDay + " 排期")
                  : ""}{" "}
              {r.reason}
            </View>
            {expanded === r.id && (
              <>
                <View className="wdNote">
                  申请号 {r.id} · 退款扣回 {money(r.recovery)}
                </View>
                <Breakdown rows={r.lines} />
              </>
            )}
          </View>
        ))}
      </View>
    </View>
  );
}
