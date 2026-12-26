import Taro from "@tarojs/taro";
import { club } from "./club";
export type Shift = {
  days: number[];
  start: number;
  end: number;
  leave?: boolean;
  finish?: boolean;
  noBooking?: boolean;
  free?: string;
  products: string[];
};
export type Focus = {
  name: string;
  grade: string;
  monthIncome: number;
  payout?: { day: string; amount: number };
  available: boolean;
  amount: number;
  blocked: boolean;
  template: string;
  authorized: boolean;
  push: string;
  work: {
    id: string;
    serviceTitle: string;
    start: number;
    end: number | null;
    startedAt?: string;
    appointment?: string;
    startRequestedAt?: string;
    refundStatus: string;
    status: string;
    share: number;
    conflict: boolean;
  }[];
  shift?: Shift;
  trend: { income: number; minutes: number; count: number; day: string }[];
  assigned: number;
  acceptance: number | null;
  chosen: number;
  complete: number;
  clients: number;
  repeat: number;
  products: { id: string; name: string }[];
  missing: string[];
};
export const money = (n: number) => "¥" + (n / 100).toFixed(2);
export async function subscribe(template: string) {
  if (process.env.TARO_ENV === "h5")
    return void Taro.showToast({ title: "网页版请查看站内消息", icon: "none" });
  const result = await Taro.requestSubscribeMessage({
    tmplIds: [template]
  } as Taro.requestSubscribeMessage.Option);
  const accept = (result as unknown as Record<string, string>)[template] === "accept";
  await club("worker-push", { template, accept });
  void Taro.showToast({ title: accept ? "已订阅下一单" : "未授权，请查看站内消息", icon: "none" });
}
