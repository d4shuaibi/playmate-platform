import { Input, View, Text, Textarea, Image } from "@tarojs/components";
import Taro, { useRouter, useDidShow } from "@tarojs/taro";
import { useRef, useState } from "react";
import {
  club,
  go,
  warn,
  yuan,
  favorite,
  type Wallet,
  type Product,
  type Ticket
} from "../../services/club";
import { miniImageSrc } from "../../services/mini-me";

export default function Hub() {
  const { topic = "", mode = "wallet", orderId = "" } = useRouter().params;
  const [wallet, set] = useState<Wallet>(),
    [products, list] = useState<Product[]>([]),
    [tickets, threads] = useState<Ticket[]>([]),
    [offset, page] = useState(0),
    [error, fail] = useState(""),
    [reply, write] = useState(topic ? topic + "：" : ""),
    [target, choose] = useState(""),
    [code, input] = useState(""),
    [loading, busy] = useState(true);
  const lock = useRef(false);
  const title = mode === "tickets" ? "客服工单" : mode === "products" ? "收藏商品" : "会员与福利";
  async function load(start = 0) {
    busy(true);
    fail("");
    try {
      if (mode === "tickets") {
        threads(
          await club<Ticket[]>(
            "tickets?orderId=" + encodeURIComponent(orderId) + "&offset=" + start
          )
        );
        page(start);
      } else if (mode === "products") list(await club<Product[]>("products"));
      else set(await club<Wallet>("wallet"));
    } catch (e) {
      fail(e instanceof Error ? e.message : "加载失败");
    } finally {
      busy(false);
    }
  }
  useDidShow(() => {
    void Taro.setNavigationBarTitle({ title });
    void load();
  });
  async function act(kind: string) {
    if (lock.current) return;
    lock.current = true;
    try {
      if (kind === "ticket") {
        if (!reply.trim()) throw Error("请填写问题或回复");
        await club("tickets", {
          id: target,
          orderId,
          subject: reply.trim().slice(0, 20),
          text: reply
        });
        write("");
        choose("");
      } else {
        if (
          kind === "exchange" &&
          !(
            await Taro.showModal({
              title: "确认兑换",
              content:
                "兑换后将扣除 " + wallet?.cfg.exchangePoints + " 积分，优惠券到期未用不退积分。"
            })
          ).confirm
        )
          return;
        await club("reward", {
          kind,
          cost: wallet?.cfg.exchangePoints,
          value: wallet?.cfg.exchangeFen,
          code:
            kind === "exchange"
              ? Date.now().toString(36) + Math.random().toString(36).slice(2)
              : code.trim()
        });
        input("");
      }
      void Taro.showToast({ title: "操作成功" });
      await load();
    } catch (e) {
      warn(e);
    } finally {
      lock.current = false;
    }
  }
  if (error)
    return (
      <View className="flow-page">
        <View onClick={() => void load()} className="flow-action">
          {error} · 重试
        </View>
      </View>
    );
  const cfg = wallet?.cfg;
  const goal = [cfg?.silver || 0, cfg?.gold || 0]
    .filter((v) => v > (wallet?.spend ?? 0))
    .sort((a, b) => a - b)[0];
  return (
    <View className="flow-page">
      <View className="flow-links">
        <View className="flow-title">{title}</View>
        <Text onClick={() => void load(offset)}>刷新</Text>
      </View>
      {loading && <View className="flow-skeleton" aria-label="加载中" />}
      {mode === "products" && (
        <>
          {!products.length && !loading && <View className="flow-copy">暂无已收藏的在售商品</View>}
          {products.map((p) => (
            <View key={p.id} className="flow-card">
              <View
                className="flow-links"
                onClick={() => go("/pages/goods-detail/index?id=" + p.id)}
              >
                {p.imageUrl && (
                  <Image
                    mode="aspectFill"
                    style={{ width: "64px", height: "64px", borderRadius: "12px" }}
                    src={miniImageSrc(p.imageUrl)}
                  />
                )}
                <View style={{ flex: 1 }}>
                  {p.name}
                  <View className="flow-copy">
                    {p.reduced ? "已降价 · " : ""}
                    {p.soldOut ? "已售罄" : "¥" + p.price.toFixed(2)}
                  </View>
                </View>
                ›
              </View>
              <Text
                onClick={() =>
                  void favorite("product", p.id, false)
                    .then(() => load())
                    .catch(warn)
                }
              >
                取消收藏
              </Text>
            </View>
          ))}
        </>
      )}
      {mode === "tickets" && (
        <>
          {(orderId || target) && (
            <View className="flow-card">
              <View className="flow-title">
                {target
                  ? "回复工单 · " + tickets.find((t) => t.id === target)?.subject
                  : "提交本单问题"}
              </View>
              <Textarea
                value={reply}
                onInput={(e) => write(e.detail.value)}
                maxlength={500}
                className="flow-field multi"
                placeholder="请说明问题和期望的处理方式，请勿提供密码"
              />
              <View className="flow-action" onClick={() => void act("ticket")}>
                发送给客服
              </View>
              {target && (
                <Text
                  onClick={() => {
                    choose("");
                    write("");
                  }}
                >
                  取消回复
                </Text>
              )}
              <View className="flow-copy">工单用于沟通。退款和验收异议请在订单详情单独提交。</View>
            </View>
          )}
          {!tickets.length && !loading && (
            <View className="flow-copy">暂无工单，可从订单详情提交问题。</View>
          )}
          {tickets.map((t) => (
            <View key={t.id} className="flow-card">
              <View className="flow-title">
                {t.order?.serviceTitle} ·{" "}
                {t.state === "open"
                  ? "待客服处理"
                  : t.state === "answered"
                    ? "客服已回复"
                    : "已关闭"}
              </View>
              <View onClick={() => go("/pages/order-detail/index?id=" + t.orderId)}>
                {t.order?.orderNo} ›
              </View>
              {t.messages.map((m, i) => (
                <View
                  key={i}
                  className="flow-copy"
                  style={{ color: m.staff ? "#d5bbff" : "#ecebf2" }}
                >
                  {m.staff ? "客服" : "我"} · {new Date(m.createdAt).toLocaleString()}
                  <View>{m.text}</View>
                </View>
              ))}
              {t.state !== "closed" && (
                <Text
                  onClick={() => {
                    choose(t.id);
                    write("");
                    void Taro.pageScrollTo({ scrollTop: 0 });
                  }}
                >
                  回复此工单 ›
                </Text>
              )}
            </View>
          ))}
          <View className="flow-links">
            {offset > 0 && <Text onClick={() => void load(offset - 20)}>上一页</Text>}
            {tickets.length === 20 && <Text onClick={() => void load(offset + 20)}>下一页</Text>}
          </View>
        </>
      )}
      {wallet && cfg && (
        <>
          <View className="flow-card">
            <View className="flow-title">{wallet.level}</View>
            <View className="flow-links">
              <Text>积分 {wallet.points}</Text>
              <Text>累计有效消费 {yuan(wallet.spend)}</Text>
            </View>
            {cfg.enabled ? (
              <View className="flow-copy">
                {goal > 0 && (
                  <View>
                    <View style={{ height: "7px", background: "#42414d", borderRadius: "8px" }}>
                      <View
                        style={{
                          height: "7px",
                          borderRadius: "8px",
                          background: "#b79bef",
                          width: Math.max(0, Math.min(100, (wallet.spend / goal) * 100)) + "%"
                        }}
                      />
                    </View>
                    再消费 {yuan(goal - wallet.spend)} 升至{goal === cfg.gold ? "金牌" : "银牌"}
                  </View>
                )}
                {cfg.silver > 0 && "银牌 " + yuan(cfg.silver) + " · "}
                {cfg.gold > 0 && "金牌 " + yuan(cfg.gold)}
                {cfg.silverBonus > 0 && <View>银牌权益 · 每满 1 元额外 {cfg.silverBonus} 分</View>}
                {cfg.goldBonus > 0 && <View>金牌权益 · 每满 1 元额外 {cfg.goldBonus} 分</View>}
                {(cfg.goldBonus > 0 || cfg.silverBonus > 0) && (
                  <View>按结单前等级计算，仅享当前档位加成。</View>
                )}
                {cfg.pointsPerYuan > 0 && (
                  <View>每笔结单实付每满 1 元积 {cfg.pointsPerYuan} 分，退款将冲回相关奖励。</View>
                )}
              </View>
            ) : (
              <View className="flow-copy">会员活动暂未开放</View>
            )}
            {wallet.points < 0 && <View>退款已冲回已用奖励，后续积分优先抵扣。</View>}
          </View>
          {cfg.enabled && (
            <View className="flow-card">
              <View className="flow-title">福利中心</View>
              {cfg.days > 0 && (
                <View>领券后 {cfg.days} 天有效，每单限一张，实付至少 0.01 元。</View>
              )}
              {wallet.newcomer && cfg.welcome > 0 && (
                <View className="flow-action" onClick={() => void act("welcome")}>
                  新人领取 · 满 {yuan(cfg.welcomeMinimum)} 减 {yuan(cfg.welcome)}
                </View>
              )}
              {wallet.claimable && cfg.coupon > 0 && (
                <View className="flow-action" onClick={() => void act("claim")}>
                  {cfg.campaign} · 满 {yuan(cfg.minimum)} 减 {yuan(cfg.coupon)}
                </View>
              )}
              {cfg.exchangePoints > 0 && (
                <View className="flow-action" onClick={() => void act("exchange")}>
                  {cfg.exchangePoints} 积分兑换 {yuan(cfg.exchangeFen)} 券
                </View>
              )}
              {cfg.invitePoints > 0 && (
                <>
                  <View className="flow-copy">
                    好友首次付款前绑定邀请码，首笔结单实付满 {yuan(cfg.inviteMinimum)}，你可获得{" "}
                    {cfg.invitePoints} 积分。
                  </View>
                  <View onClick={() => void Taro.setClipboardData({ data: wallet.code })}>
                    我的邀请码 · {wallet.code} · 复制
                  </View>
                  {wallet.canBind && (
                    <>
                      <Input
                        className="flow-field"
                        value={code}
                        onInput={(e) => input(e.detail.value)}
                        placeholder="输入好友的邀请码"
                      />
                      <Text onClick={() => void act("bind")}>确认绑定（不可更改）</Text>
                    </>
                  )}
                </>
              )}
            </View>
          )}
          <View className="flow-card">
            <View className="flow-title">可用券 · {wallet.coupons.length}</View>
            {wallet.coupons.map((c) => (
              <View key={c.id} className="flow-copy">
                {c.label} · 满 {yuan(c.minimum)} 减 {yuan(c.amount)}
                <View>
                  {Date.parse(c.expiresAt) - Date.now() < 259200000 ? "即将过期 · " : ""}有效至{" "}
                  {new Date(c.expiresAt).toLocaleString()}
                </View>
              </View>
            ))}
          </View>
          <View className="flow-card">
            {wallet.past?.map((c, i) => (
              <View key={i} className="flow-copy">
                {c.label} · {yuan(c.amount)} · {c.state}
              </View>
            ))}
            <View className="flow-title">近期积分记录</View>
            {wallet.history.map((h, i) => (
              <View key={i} className="flow-links">
                <Text>
                  {h.event} · {new Date(h.createdAt).toLocaleDateString()}
                </Text>
                <Text>
                  {h.points > 0 ? "+" : ""}
                  {h.points}
                </Text>
              </View>
            ))}
          </View>
        </>
      )}
    </View>
  );
}
