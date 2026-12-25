import { View, Text, Input, Textarea } from "@tarojs/components";
import Taro from "@tarojs/taro";
import { useState } from "react";
import { club, go, warn } from "../services/club";
import type { MiniOrder } from "../services/orders";
import { money } from "../services/shift";
export function Agreement({
  order: o,
  worker = false,
  reload
}: {
  order: MiniOrder;
  worker?: boolean;
  reload: () => unknown;
}) {
  const [text, type] = useState(""),
    [extra, minutes] = useState(""),
    [open, toggle] = useState(false),
    [busy, lock] = useState(false);
  const wait = o.startRequestedAt
    ? Math.max(0, Math.floor((Date.now() - Date.parse(o.startRequestedAt)) / 60000))
    : 0;
  const c = o.changeRequest,
    a = o.assessment,
    e = o.earnings;
  async function act(act: string) {
    if (busy) return;
    lock(true);
    try {
      if (
        ["exit", "agree", "propose"].includes(act) &&
        !(
          await Taro.showModal({
            title: act === "exit" ? "确认免责退出？" : "确认免费变更？",
            content:
              act === "exit" ? "本单交回平台处理，不计拒单。" : "变更不得涉及加价，双方确认后生效。"
          })
        ).confirm
      )
        return;
      await club("service-change", { act, id: o.id, revision: o.revision, text, extra });
      toggle(false);
      type("");
      minutes("");
      if (act === "exit") return void Taro.navigateBack();
      await reload();
    } catch (e) {
      warn(e);
    } finally {
      lock(false);
    }
  }
  return (
    <>
      {a && (
        <View className="flow-card">
          客服核实 · {a.responsibility}
          <View className="flow-copy">{a.reason}</View>处理建议 · {a.suggest}
        </View>
      )}
      {worker && e && !!o.timer?.duration && (
        <View className="flow-copy">
          约定时长 {o.timer.duration} 分钟 · 预计时薪{" "}
          {money(((e.gross - e.fee) * 60) / o.timer.duration)}（抵押金前）
        </View>
      )}
      {worker &&
        o.status === "serving" &&
        !o.startedAt &&
        o.startRequestedAt &&
        o.refundStatus !== "pending" && (
          <View className="flow-card">
            已等待 {wait} 分钟 · 未计时
            <View className="flow-copy">2 分钟提醒老板，10 分钟转客服，15 分钟可免责退出。</View>
            <View className="flow-links">
              {wait >= 5 && !o.startNudge && (
                <Text onClick={() => void act("nudge")}>催促开工</Text>
              )}
              {o.startNudge && <Text>已催促</Text>}
              {wait >= 15 && <Text onClick={() => void act("exit")}>免责退出</Text>}
            </View>
          </View>
        )}
      {o.status === "serving" && o.refundStatus !== "pending" && (
        <View className="flow-card">
          <View className="flow-title">服务变更</View>
          {c?.state === "pending" ? (
            <>
              <View>
                {c.text} {c.extra ? " · 免费延长 " + c.extra + " 分钟" : ""}
              </View>
              <View className="flow-links">
                {worker ? (
                  <Text onClick={() => void act("withdraw")}>待老板确认 · 撤回</Text>
                ) : (
                  <>
                    <Text onClick={() => void act("reject")}>保留原约定</Text>
                    <Text onClick={() => void act("agree")}>同意变更</Text>
                  </>
                )}
              </View>
            </>
          ) : (
            worker && (
              <Text className="flow-active" onClick={() => toggle(!open)}>
                {open ? "收起" : "提出免费变更 ›"}
              </Text>
            )
          )}
          {open && worker && c?.state !== "pending" && (
            <>
              <Textarea
                className="flow-field multi"
                maxlength={300}
                value={text}
                onInput={(e) => type(e.detail.value)}
                placeholder="填写变更内容，老板同意后生效"
              />
              {!!o.timer?.duration && (
                <Input
                  className="flow-field"
                  type="number"
                  value={extra}
                  placeholder="免费延长分钟数（0–240）"
                  onInput={(e) => minutes(e.detail.value)}
                />
              )}
              <View className="flow-action" onClick={() => void act("propose")}>
                提交确认
              </View>
            </>
          )}
          <View className="flow-copy">加价需求请由老板另购对应商品，原单约定和价格不变。</View>
          {!worker && (
            <Text
              className="flow-active"
              onClick={() => go("/pages/goods-detail/index?id=" + encodeURIComponent(o.productId))}
            >
              查看原商品并另购 ›
            </Text>
          )}
        </View>
      )}
    </>
  );
}
