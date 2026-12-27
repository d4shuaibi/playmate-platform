import Taro from "@tarojs/taro";
import {
  requestMiniWechatPrepay,
  syncMiniOrderPayState,
  type MiniWechatPrepayResult
} from "./orders";
import { inWechat, officialConfig } from "./official";

type Params = Extract<MiniWechatPrepayResult, { mockPaid: false }>["payment"];
type Bridge = {
  invoke(name: string, args: Params, done: (result: { err_msg?: string }) => void): void;
};
const getBridge = () => (window as Window & { WeixinJSBridge?: Bridge }).WeixinJSBridge;

export async function checkPayment() {
  if (process.env.TARO_ENV !== "h5") return;
  if (!inWechat()) throw Error("请在微信内支付");
  if (!(await officialConfig()).pay) throw Error("服务号收款暂未开放");
}
async function invoke(params: Params) {
  if (process.env.TARO_ENV !== "h5") return Taro.requestPayment(params);
  if (!params.appId) throw Error("缺少服务号支付参数");
  if (!getBridge())
    await new Promise<void>((resolve, reject) => {
      function ready() {
        clearTimeout(timer);
        resolve();
      }
      const timer = setTimeout(() => {
        document.removeEventListener("WeixinJSBridgeReady", ready);
        reject(Error("微信支付未就绪，请重新打开页面"));
      }, 5000);
      document.addEventListener("WeixinJSBridgeReady", ready, { once: true });
    });
  const bridge = getBridge();
  if (!bridge) throw Error("请在微信内支付");
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(Error("支付超时，请核对订单")), 90000);
    bridge.invoke("getBrandWCPayRequest", params, (result) => {
      clearTimeout(timer);
      const msg = result?.err_msg;
      if (msg === "get_brand_wcpay_request:ok") resolve();
      else reject(Error(msg?.endsWith(":cancel") ? "已取消支付" : "支付未完成，请核对订单"));
    });
  });
}

// 收银台返回仅代表交互结果。只有后端查单或已验签的通知可确认到账。
const running = new Map<string, Promise<void>>();
export function payOrder(id: string) {
  const current = running.get(id);
  if (current) return current;
  const task = (async () => {
    await checkPayment();
    const result = await requestMiniWechatPrepay(id);
    if (result.mockPaid) {
      if (process.env.TARO_ENV === "h5") throw Error("支付渠道异常");
      return;
    }
    let failure: unknown;
    try {
      await invoke(result.payment);
    } catch (e) {
      failure = e;
    }
    for (let i = 0; i < 3; i++) {
      const order = await syncMiniOrderPayState(id).catch(() => null);
      if (order?.status === "cancelled") throw Error("订单已取消，请核对支付状态");
      if (order && ["pendingTake", "serving", "pendingDone", "done"].includes(order.status)) return;
      if (failure) throw failure;
      if (i < 2) await new Promise((resolve) => setTimeout(resolve, 800));
    }
    throw Error("支付结果确认中，请到订单详情核对");
  })().finally(() => running.delete(id));
  running.set(id, task);
  return task;
}
