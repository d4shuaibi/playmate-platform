import { useCallback, useEffect, useRef, useState } from "react";
import {
  View,
  Input,
  Text,
  Textarea,
  Image,
  Button,
  Checkbox,
  CheckboxGroup
} from "@tarojs/components";
import Taro, { useRouter } from "@tarojs/taro";
import { getToken } from "../../utils/session";
import { beginLogin } from "../../services/official";
import { club, yuan } from "../../services/club";
import { checkPayment, payOrder } from "../../services/payment";
import { redirectToPage } from "../../utils/tab-nav";
import "./index.scss";

type Offer = {
  title: string;
  rules: string;
  priceFen: number;
  discountFen: number;
  note: string;
  workerName?: string;
  channel: string;
  expiresAt: string;
  orderId?: string;
  orderNo?: string;
  status?: string;
  code?: string;
  reported: boolean;
  hours: number;
};
const detail = (id: string) =>
  redirectToPage("/pages/order-detail/index?id=" + encodeURIComponent(id));
export default function OfferPage() {
  const { token = "", orderId = "" } = useRouter().params;
  const [offer, set] = useState<Offer>(),
    [gameId, game] = useState(""),
    [region, zone] = useState(""),
    [note, memo] = useState(""),
    [tx, trade] = useState(""),
    [accepted, agree] = useState(false),
    [replace, allow] = useState(false),
    [busy, wait] = useState(false),
    [error, hint] = useState("");
  const lock = useRef(false);
  const load = useCallback(async () => {
    if (!getToken()) return;
    hint("");
    try {
      const next = await club<Offer>("offer/read", { token, orderId });
      set(next);
      if (next.orderId && (next.status !== "pendingPay" || next.channel !== "code"))
        await detail(next.orderId);
    } catch (e) {
      hint(e instanceof Error ? e.message : "链接暂不可用");
    }
  }, [token, orderId]);
  useEffect(() => {
    void load();
  }, [load]);
  async function submit() {
    if (!offer || lock.current) return;
    lock.current = true;
    wait(true);
    hint("");
    try {
      if (offer.orderId) {
        if (!/^\d{18,40}$/.test(tx.trim())) throw Error("请填写微信支付账单中的完整交易单号");
        await club("offer/report", { orderId: offer.orderId, tx: tx.trim() });
        trade("");
        await load();
        return;
      }
      if (!gameId.trim() || !region.trim() || !accepted)
        throw Error("请填写游戏 ID、区服并确认服务约定");
      if (offer.channel === "jsapi") await checkPayment();
      const { id } = await club<{ id: string }>("offer/claim", {
        token,
        total: offer.priceFen - offer.discountFen,
        gameId,
        region,
        note,
        accepted,
        replace,
        hours: offer.hours
      });
      if (offer.channel === "code") {
        await load();
        return;
      }
      try {
        await payOrder(id);
      } catch (e) {
        await Taro.showModal({
          title: "请核对订单状态",
          content: e instanceof Error ? e.message : "暂未确认到账，请勿重复付款",
          showCancel: false
        });
      }
      await detail(id);
    } catch (e) {
      hint(e instanceof Error ? e.message : "提交未确认，请刷新核对");
    } finally {
      lock.current = false;
      wait(false);
    }
  }
  return (
    <View className="offer">
      <View className="offer__tag">澜动电竞 / 客服专属订单</View>
      {!offer ? (
        <View className="offer__box">
          {error || (getToken() ? "正在核对报价…" : "仅限本人使用，请在微信中登录确认。")}
          {(!getToken() || error) && <Button onClick={() => void beginLogin()}>微信登录</Button>}
          {error && <Button onClick={() => void load()}>重新核对</Button>}
        </View>
      ) : (
        <>
          <View className="offer__box">
            <View className="offer__title">{offer.title}</View>
            <View>{offer.workerName ? "指定打手 · " + offer.workerName : "客服统一派单"}</View>
            <View>
              商品原价 {yuan(offer.priceFen)} 平台优惠 {yuan(offer.discountFen)}
            </View>
            <View className="offer__amount">应付 {yuan(offer.priceFen - offer.discountFen)}</View>
            {offer.note && <View>服务约定 {offer.note}</View>}
            <View>
              {offer.orderNo
                ? "订单号 " + offer.orderNo
                : "请于 " + new Date(offer.expiresAt).toLocaleString() + " 前确认，勿转发"}
            </View>
          </View>
          {!offer.orderId ? (
            <>
              <View className="offer__box">
                <Input
                  value={gameId}
                  onInput={(e) => game(e.detail.value)}
                  maxlength={64}
                  placeholder="游戏 ID（必填）"
                />
                <Input
                  value={region}
                  onInput={(e) => zone(e.detail.value)}
                  maxlength={64}
                  placeholder="区服（必填）"
                />
                <Textarea
                  value={note}
                  onInput={(e) => memo(e.detail.value)}
                  maxlength={110}
                  placeholder="给客服留言（选填，勿填写密码）"
                />
              </View>
              <View className="offer__box">
                <View className="offer__title">服务与售后规则</View>
                <View style={{ whiteSpace: "pre-wrap" }}>{offer.rules}</View>
                {!!offer.hours && (
                  <View>
                    打手提交说明和截图后，请在 {offer.hours} 小时内验收，无争议逾期将自动验收结算。
                  </View>
                )}
                {!!offer.workerName && (
                  <CheckboxGroup onChange={(e) => allow(!!e.detail.value.length)}>
                    <Checkbox checked={replace} value="yes" />
                    指定打手不可接时，允许客服换人
                  </CheckboxGroup>
                )}
                <CheckboxGroup onChange={(e) => agree(!!e.detail.value.length)}>
                  <Checkbox value="ok" checked={accepted} />
                  我已满 18 周岁，已核对金额、商品及服务规则
                  {offer.hours ? "，同意无争议自动验收" : ""}
                </CheckboxGroup>
              </View>
              <Button disabled={busy || !accepted} loading={busy} onClick={() => void submit()}>
                {offer.channel === "code" ? "确认订单并查看公司收款码" : "确认并微信支付"} ·{" "}
                {yuan(offer.priceFen - offer.discountFen)}
              </Button>
            </>
          ) : offer.channel === "code" && offer.status === "pendingPay" ? (
            <View className="offer__box">
              <View className="offer__title">
                {offer.reported ? "已申报 · 等待财务核销" : "公司收款码 · 人工核销"}
              </View>
              {offer.reported ? (
                <View>
                  请勿再次付款。财务核对账单并向微信查验成功后才会派单。如单号有误，请重新填写。
                </View>
              ) : (
                <>
                  <View>
                    已付款请直接填单号，切勿重复支付。请核对收款主体和应付金额，付款备注填订单号。禁止私人转账。
                  </View>
                  {offer.code ? (
                    <Image
                      src={offer.code}
                      mode="aspectFit"
                      showMenuByLongpress
                      className="offer__qr"
                    />
                  ) : (
                    <View>收款码未开放，请联系客服。</View>
                  )}
                </>
              )}
              <Input
                type="text"
                maxlength={40}
                value={tx}
                placeholder="微信账单详情里的交易单号"
                onInput={(e) => trade(e.detail.value)}
              />
              <Button disabled={busy || !tx} onClick={() => void submit()}>
                {offer.reported ? "更正单号" : "我已付款，提交核对"}
              </Button>
              <Button onClick={() => void load()}>刷新核销状态</Button>
              <Button onClick={() => void detail(offer.orderId!)}>查看订单</Button>
            </View>
          ) : (
            <Button onClick={() => void detail(offer.orderId!)}>查看原订单</Button>
          )}
          {error && (
            <View className="offer__error">
              <Text>{error}</Text>
              <Button onClick={() => void load()}>重新核对</Button>
            </View>
          )}
        </>
      )}
    </View>
  );
}
