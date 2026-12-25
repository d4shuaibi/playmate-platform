import { club, yuan, warn, type Roster, type Coupon, type Wallet } from "../../services/club";
import { fetchMiniOrderDetail } from "../../services/orders";
import { gameAccount } from "../../services/orders";
import { catalogPath } from "../../utils/catalog-label";
import { View, Input, Textarea, CheckboxGroup, Checkbox, Text } from "@tarojs/components";
import Taro, { useRouter } from "@tarojs/taro";
import { useEffect, useState, useRef } from "react";
import { fetchMiniProductDetail, type MiniProduct } from "../../services/products";
import { createMiniOrder, type AvailableWorker } from "../../services/orders";
import { redirectToPage } from "../../utils/tab-nav";
export default function Checkout() {
  const { id = "", worker: chosen = "", again = "" } = useRouter().params;
  const [coupons, cards] = useState<Coupon[]>([]),
    [coupon, useCoupon] = useState<Coupon>(),
    [loadingChoice, pending] = useState(!!chosen || !!again);
  const [choiceError, blocked] = useState(false);
  useEffect(() => {
    let active = true;
    void club<Wallet>("wallet")
      .then((w) => {
        if (active) cards(w.coupons);
      })
      .catch(warn);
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
  async function submit() {
    if (!p || p.soldOut || lock.current || loadingChoice) return;
    if (choiceError) return warn(Error("请重新选人或明确选择客服派单"));
    if (!gameId.trim() || !region.trim() || !accepted)
      return void Taro.showToast({ title: "请填写游戏ID、区服并确认规则", icon: "none" });
    lock.current = true;
    try {
      const order = await createMiniOrder({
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
        accepted
      });
      await redirectToPage("/pages/order-detail/index?id=" + encodeURIComponent(order.id)).catch(
        () => {
          void Taro.showToast({
            title: "订单已创建，请在我的订单中支付",
            icon: "none",
            duration: 3000
          });
        }
      );
    } catch (e) {
      lock.current = false;
      const message = e instanceof Error ? e.message : "下单失败";
      void Taro.showToast({ title: message, icon: "none", duration: 3000 });
      if (message.includes("售罄") || message.includes("信息变更")) {
        void fetchMiniProductDetail(id)
          .then((next) => {
            set(next);
            useCoupon(undefined);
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
                {coupons.map((c) => {
                  const can =
                    c.minimum <= Math.round(p.price * 100) && c.amount < Math.round(p.price * 100);
                  return (
                    <View
                      key={c.id}
                      className="flow-copy"
                      style={{ color: can ? "#d5beff" : "#898794" }}
                      onClick={() => {
                        if (can) useCoupon(coupon?.id === c.id ? undefined : c);
                      }}
                    >
                      {coupon?.id === c.id ? "◉ " : "○ "}
                      {c.label} · 满 {yuan(c.minimum)} 减 {yuan(c.amount)}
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
            <View style={{ display: "flex", alignItems: "center" }}>
              <CheckboxGroup onChange={(e) => agree(e.detail.value.includes("ok"))}>
                <Checkbox checked={accepted} value="ok" color="#7947dd" />
              </CheckboxGroup>
              <Text onClick={() => agree(!accepted)}>我已阅读并同意服务规则</Text>
            </View>
          </View>
          <View className="flow-action" onClick={submit}>
            {p.soldOut
              ? "已售罄"
              : loadingChoice
                ? "正在核对…"
                : "提交订单 · " + yuan(Math.round(p.price * 100) - (coupon?.amount ?? 0))}
          </View>
        </>
      ) : (
        error || "加载中…"
      )}
    </View>
  );
}
