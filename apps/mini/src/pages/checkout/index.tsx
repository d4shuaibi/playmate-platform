import {
  bestCoupon,
  browse,
  club,
  yuan,
  warn,
  type Roster,
  type Coupon,
  type Wallet
} from "../../services/club";
import { fetchMiniOrderDetail } from "../../services/orders";
import { requestMiniWechatPrepay, syncMiniOrderPayState, gameAccount } from "../../services/orders";
import { catalogPath } from "../../utils/catalog-label";
import { Picker, View, Input, Textarea, CheckboxGroup, Checkbox, Text } from "@tarojs/components";
import Taro, { useRouter } from "@tarojs/taro";
import { useEffect, useState, useRef } from "react";
import { fetchMiniProductDetail, type MiniProduct } from "../../services/products";
import { createMiniOrder, type AvailableWorker } from "../../services/orders";
import { redirectToPage } from "../../utils/tab-nav";
export default function Checkout() {
  const { id = "", worker: chosen = "", again = "" } = useRouter().params;
  const [hours, setHours] = useState<number>();
  useEffect(() => {
    void club<{ hours: number }>("worker-policy")
      .then((p) => setHours(p.hours))
      .catch(() => setHours(0));
  }, []);
  const [coupons, cards] = useState<Coupon[]>([]),
    [coupon, setCoupon] = useState<Coupon>(),
    [loadingChoice, pending] = useState(!!chosen || !!again);
  const [scheduled, schedule] = useState(false),
    [day, setDay] = useState(""),
    [hour, setHour] = useState(""),
    [manual, override] = useState(false),
    [free, setFree] = useState<number>(),
    [walletBusy, loadingWallet] = useState(true);
  const [choiceError, blocked] = useState(false);
  useEffect(() => {
    let active = true;
    void browse<{ free: number }>("product?id=" + encodeURIComponent(id))
      .then((x) => {
        if (active) setFree(x.free);
      })
      .catch(() => undefined);
    void club<Wallet>("wallet")
      .then((w) => {
        if (active) cards(w.coupons);
      })
      .catch(warn)
      .finally(() => {
        if (active) loadingWallet(false);
      });
    if (chosen || again)
      void (async () => {
        try {
          if (chosen) {
            const w = (await club<Roster>("workers?id=" + encodeURIComponent(chosen))).items[0];
            if (!w?.online || !w.products.some((p) => p.id === id))
              throw Error("该打手暂不可选，请重新选择");
            if (active) select(w);
          }
          if (again) {
            const prev = await fetchMiniOrderDetail(again);
            const current = await fetchMiniProductDetail(id);
            if (
              prev.status !== "done" ||
              prev.productId !== id ||
              prev.gameName !== current.gameName ||
              prev.gamePlatform !== current.gamePlatform
            )
              throw Error("商品或平台已变化，请重新确认资料");
            if (active && !dirty.current) {
              game(prev.gameId ?? "");
              zone(prev.region ?? "");
              memo(prev.note ?? "");
              hint("已带入上次服务资料，请重新确认价格、规则和打手");
              if (!chosen) {
                const partner = await club<string | null>(
                  "partner?id=" + encodeURIComponent(again)
                );
                const last = partner
                  ? (await club<Roster>("workers?id=" + encodeURIComponent(partner))).items[0]
                  : null;
                if (active && last?.online && last.products.some((x) => x.id === id)) {
                  const result = await Taro.showModal({
                    title: "继续找 " + last.name + "？",
                    content: last.busy
                      ? "该打手" + last.busy + "，可能需要等待。"
                      : "上次的打手当前在线。",
                    confirmText: "继续找他",
                    cancelText: "换个人"
                  });
                  if (active) {
                    if (result.confirm) select(last);
                    else pickAgain();
                  }
                } else if (active) hint("上次打手已离线或不再提供该服务，请重新选择。");
              }
            }
          }
        } catch (e) {
          if (active) {
            blocked(!!chosen);
            warn(e);
          }
        } finally {
          if (active) pending(false);
        }
      })();
    return () => {
      active = false;
    };
  }, [chosen, again, id]);
  const [p, set] = useState<MiniProduct>(),
    [gameId, game] = useState(""),
    [region, zone] = useState(""),
    [note, memo] = useState(""),
    [accepted, agree] = useState(false),
    [error, fail] = useState("");
  useEffect(() => {
    if (!manual && p) setCoupon(bestCoupon(coupons, Math.round(p.price * 100)));
  }, [manual, coupons, p]);
  const [allowReplacement, setReplacement] = useState(false);
  const [saved, setSaved] = useState(false);
  const dirty = useRef(false);
  const [accountHint, hint] = useState("");
  useEffect(() => {
    let active = true;
    void gameAccount(id)
      .then((a) => {
        if (!active || !a) return;
        setSaved(true);
        if (!dirty.current && !again) {
          game(a.gameId);
          zone(a.region);
          hint("已填入本游戏、本平台的默认账号");
        }
      })
      .catch(() => {
        if (active) hint("默认账号加载失败，请手动填写");
      });
    return () => {
      active = false;
    };
  }, [id]);
  async function save(remove: boolean) {
    if (!remove && (!gameId.trim() || !region.trim())) return hint("请先填写游戏 ID 和区服");
    dirty.current = true;
    try {
      await gameAccount(id, remove ? { remove: true } : { gameId, region });
      setSaved(!remove);
      hint(remove ? "已删除默认账号，本单填写内容保留" : "已保存，下次同游戏同平台自动填入");
    } catch (e) {
      hint(e instanceof Error ? e.message : "保存失败，请重试");
    }
  }
  const [paying, busy] = useState(false);
  const lock = useRef(false);
  const requestId = useRef(Date.now().toString(36) + "-" + Math.random().toString(36).slice(2));
  const [worker, select] = useState<AvailableWorker>();
  useEffect(() => {
    const choose = (w?: AvailableWorker) => {
      select(w);
      blocked(false);
    };
    const event = "worker-choice-" + requestId.current;
    Taro.eventCenter.on(event, choose);
    return () => {
      Taro.eventCenter.off(event, choose);
    };
  }, []);
  function pick() {
    if (lock.current) return;
    void Taro.navigateTo({
      url:
        "/pages/worker-picker/index?key=" +
        requestId.current +
        "&productId=" +
        encodeURIComponent(id) +
        "&selected=" +
        encodeURIComponent(worker?.id ?? "")
    });
  }
  useEffect(() => {
    fetchMiniProductDetail(id)
      .then(set)
      .catch(() => {
        fail("商品不可用，请返回重新选择");
        void Taro.showToast({ title: "商品不可用，请返回重新选择", icon: "none" });
      });
  }, [id]);
  function pickAgain() {
    void Taro.navigateTo({
      url:
        "/pages/worker-picker/index?key=" +
        requestId.current +
        "&productId=" +
        encodeURIComponent(id)
    });
  }
  async function submit() {
    if (process.env.TARO_ENV === "h5")
      return void Taro.showToast({ title: "预览版暂未开放下单和支付", icon: "none" });
    if (!p || p.soldOut || lock.current || loadingChoice) return;
    if (walletBusy) return warn(Error("正在核对可用优惠"));
    if (scheduled && (!day || !hour)) return warn(Error("请选择预约日期和时间"));
    if (choiceError) return warn(Error("请重新选人或明确选择客服派单"));
    if (hours === undefined) return hint("正在获取验收规则");
    if (!gameId.trim() || !region.trim() || !accepted)
      return void Taro.showToast({ title: "请填写游戏ID、区服并确认规则", icon: "none" });
    lock.current = true;
    busy(true);
    try {
      const order = await createMiniOrder({
        appointment: scheduled ? day + "T" + hour + ":00+08:00" : undefined,
        requestId: requestId.current,
        couponId: coupon?.id,
        discountFen: coupon?.amount,
        preferredWorkerId: worker?.id,
        allowReplacement,
        productId: p.id,
        price: p.price,
        rules: p.rules,
        gameId,
        region,
        note,
        autoHours: hours,
        accepted
      });
      if (order.status === "pendingPay") {
        try {
          const pay = await requestMiniWechatPrepay(order.id);
          if (!pay.mockPaid) {
            await Taro.requestPayment({ ...pay.payment });
            for (let i = 0; i < 3; i++) {
              const latest = await syncMiniOrderPayState(order.id).catch(() => undefined);
              if (latest && latest.status !== "pendingPay") break;
              await new Promise((resolve) => setTimeout(resolve, 450));
            }
          }
        } catch {
          warn(Error("订单已保留，请在详情核对支付状态"));
        }
      }
      await redirectToPage("/pages/order-detail/index?id=" + encodeURIComponent(order.id)).catch(
        () => {
          void Taro.showToast({
            title: "请到我的订单核对付款状态",
            icon: "none",
            duration: 3000
          });
        }
      );
    } catch (e) {
      busy(false);
      lock.current = false;
      const message = e instanceof Error ? e.message : "下单失败";
      void Taro.showToast({ title: message, icon: "none", duration: 3000 });
      if (message.includes("优惠")) {
        agree(false);
        setCoupon(undefined);
        cards([]);
        loadingWallet(true);
        void club<Wallet>("wallet")
          .then((w) => cards(w.coupons))
          .catch(warn)
          .finally(() => loadingWallet(false));
      }
      if (message.includes("售罄") || message.includes("信息变更")) {
        void fetchMiniProductDetail(id)
          .then((next) => {
            set(next);
            setCoupon(undefined);
            agree(false);
          })
          .catch(() => undefined);
      }
    }
  }
  return (
    <View className="flow-page">
      {p ? (
        <>
          <View className="flow-card">
            <View className="flow-title">{p.name} × 1</View>
            <View style={{ color: "#cbb8f8", fontSize: "13px", marginBottom: "6px" }}>
              {catalogPath(p)}
            </View>
            ¥{p.price.toFixed(2)}
          </View>
          <View className="flow-card">
            <View className="flow-title">是否自主选打手？</View>
            {!scheduled && (
              <View className="flow-copy">
                {worker?.busy
                  ? "当前打手" + worker.busy + "，可能需要等待"
                  : free === 0
                    ? "暂无空闲打手，付款后需等待安排"
                    : free === undefined
                      ? "接单情况以实际确认为准"
                      : "当前空闲 " + free + " 人，付款后确认接单"}
              </View>
            )}
            <View className="flow-links">
              <Text onClick={() => schedule(false)}>{!scheduled ? "● " : "○ "}立即服务</Text>
              <Text onClick={() => schedule(true)}>{scheduled ? "● " : "○ "}预约服务</Text>
            </View>
            {scheduled && (
              <View className="flow-card">
                <Picker
                  mode="date"
                  value={day || new Date(Date.now() + 28800000).toISOString().slice(0, 10)}
                  onChange={(e) => setDay(e.detail.value)}
                >
                  <View>{day || "选择日期"} ›</View>
                </Picker>
                <Picker
                  mode="time"
                  value={hour || "12:00"}
                  onChange={(e) => setHour(e.detail.value)}
                >
                  <View>{hour || "选择时间"} ›</View>
                </Picker>
                <View className="flow-copy">
                  北京时间，提前 5 分钟至 30 天。预约需客服或打手确认，请在订单留言中核对。
                </View>
              </View>
            )}
            <View className="flow-links">
              {["否 · 客服派单", "是 · 自主选择"].map((label, i) => (
                <View
                  key={label}
                  onClick={() => {
                    if (!loadingChoice) {
                      if (i) pick();
                      else {
                        select(undefined);
                        blocked(false);
                      }
                    }
                  }}
                  style={{
                    flex: 1,
                    textAlign: "center",
                    borderRadius: "10px",
                    padding: "10px 0",
                    background: Boolean(i) === Boolean(worker) ? "#ceb6ff" : "#34343e",
                    color: Boolean(i) === Boolean(worker) ? "#291d42" : "#ddd9e8"
                  }}
                >
                  {label}
                </View>
              ))}
            </View>
            {choiceError && <View className="flow-copy">原打手不可选，请重新选择派单方式。</View>}
            {worker && (
              <>
                <View className="flow-links" onClick={pick}>
                  <Text>已选 · {worker.name}</Text>
                  <Text style={{ flexShrink: 0, color: "#ceb6ff" }}>重新选择 ›</Text>
                </View>
                <View className="flow-copy">若对方无法接单或拒单</View>
                {["由我重新选择", "接受客服安排其他打手"].map((label, i) => (
                  <View
                    key={label}
                    style={{
                      padding: "6px 0",
                      color: allowReplacement === !!i ? "#d6baff" : "#b0aeba"
                    }}
                    onClick={() => setReplacement(!!i)}
                  >
                    {allowReplacement === !!i ? "◉ " : "○ "}
                    {label}
                  </View>
                ))}
              </>
            )}
          </View>
          <View className="flow-card">
            <View className="flow-title">服务信息</View>游戏 ID *
            <Input
              className="flow-field"
              maxlength={64}
              placeholder="填写游戏内的角色 ID"
              value={gameId}
              onInput={(e) => {
                dirty.current = true;
                game(e.detail.value);
              }}
            />
            区服 *
            <Input
              className="flow-field"
              maxlength={64}
              placeholder="如微信区 / QQ 区"
              value={region}
              onInput={(e) => {
                dirty.current = true;
                zone(e.detail.value);
              }}
            />
            <View className="flow-links">
              <Text onClick={() => void save(false)}>保存为本平台默认账号</Text>
              {saved && <Text onClick={() => void save(true)}>删除默认账号</Text>}
            </View>
            <View className="flow-copy">{accountHint}</View>备注（选填）
            <Textarea
              className="flow-field multi"
              maxlength={300}
              value={note}
              placeholder="地图、时间或其他需求，请勿填写密码"
              onInput={(e) => memo(e.detail.value)}
            />
          </View>
          <View className="flow-card">
            {coupons.length > 0 && (
              <>
                <View className="flow-title">优惠券 · 限用一张</View>
                {coupon && !manual && <View>已推荐最优惠的券</View>}
                <Text
                  onClick={() => {
                    override(true);
                    setCoupon(undefined);
                  }}
                >
                  不使用优惠券
                </Text>
                {coupons.map((c) => {
                  const can =
                    c.minimum <= Math.round(p.price * 100) && c.amount < Math.round(p.price * 100);
                  return (
                    <View
                      key={c.id}
                      className="flow-copy"
                      style={{ color: can ? "#d5beff" : "#898794" }}
                      onClick={() => {
                        if (can) override(true);
                        if (can) setCoupon(coupon?.id === c.id ? undefined : c);
                      }}
                    >
                      {coupon?.id === c.id ? "◉ " : "○ "}
                      {c.label} · {c.expiresAt.slice(0, 10)} 到期 · 满 {yuan(c.minimum)} 减{" "}
                      {yuan(c.amount)}
                      {!can ? "（未满足门槛或实付不足1分）" : ""}
                    </View>
                  );
                })}
                {coupon && (
                  <View className="flow-copy">
                    已减 {yuan(coupon.amount)}，取消待付款订单后返还未过期券。
                  </View>
                )}
              </>
            )}
            <View className="flow-title">下单须知</View>
            <View className="flow-copy">{p.rules}</View>
            {!!hours && (
              <View className="flow-copy">
                打手提交说明和截图后，请在 {hours}{" "}
                小时内验收。逾期无争议将自动验收结算。如有问题，请及时提交异议。
              </View>
            )}
            <View style={{ display: "flex", alignItems: "center" }}>
              <CheckboxGroup onChange={(e) => agree(e.detail.value.includes("ok"))}>
                <Checkbox
                  disabled={hours === undefined}
                  checked={accepted}
                  value="ok"
                  color="#7947dd"
                />
              </CheckboxGroup>
              <Text onClick={() => hours !== undefined && agree(!accepted)}>
                我已满18周岁，同意服务规则{hours ? "及" + hours + "小时无争议自动验收" : ""}
              </Text>
            </View>
          </View>
          <View className="flow-action" onClick={submit}>
            {p.soldOut
              ? "已售罄"
              : paying
                ? "正在处理，请勿重复支付"
                : loadingChoice || walletBusy
                  ? "正在核对…"
                  : "立即支付 · " + yuan(Math.round(p.price * 100) - (coupon?.amount ?? 0))}
          </View>
        </>
      ) : error ? (
        <View
          className="flow-action"
          onClick={() =>
            void Taro.redirectTo({
              url:
                "/pages/checkout/index?id=" +
                encodeURIComponent(id) +
                (chosen ? "&worker=" + encodeURIComponent(chosen) : "") +
                (again ? "&again=" + encodeURIComponent(again) : "")
            })
          }
        >
          {error} · 重试
        </View>
      ) : (
        <View className="flow-skeleton" />
      )}
    </View>
  );
}
