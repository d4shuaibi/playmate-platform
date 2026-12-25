import { request } from "./http";
import Taro from "@tarojs/taro";
export type Product = {
  id: string;
  name: string;
  price: number;
  platform: string;
  gameName: string;
  soldOut?: boolean;
  imageUrl?: string;
};
export type Worker = {
  id: string;
  workerCode: string;
  name: string;
  grade: string;
  avatarUrl: string | null;
  online: boolean;
  favorite: boolean;
  bio: string;
  album: string[];
  completed: number;
  reviews: number;
  rating: number | null;
  products: Product[];
};
export type Review = { rating: number; review: string; completedAt: string; serviceTitle: string };
export type Roster = { items: Worker[]; reviews: Review[]; more: boolean };
export type Coupon = {
  id: string;
  label: string;
  amount: number;
  minimum: number;
  expiresAt: string;
};
export type Wallet = {
  level: string;
  points: number;
  spend: number;
  code: string;
  bound: boolean;
  canBind: boolean;
  claimable: boolean;
  newcomer: boolean;
  history: { event: string; points: number; createdAt: string }[];
  coupons: Coupon[];
  cfg: {
    enabled: boolean;
    campaign: string;
    coupon: number;
    minimum: number;
    welcome: number;
    welcomeMinimum: number;
    exchangePoints: number;
    exchangeFen: number;
    invitePoints: number;
    inviteMinimum: number;
    pointsPerYuan: number;
    silver: number;
    gold: number;
    days: number;
  };
};
export type Ticket = {
  id: string;
  orderId: string;
  subject: string;
  state: string;
  order: { orderNo: string; serviceTitle: string };
  messages: { text: string; staff: boolean; createdAt: string }[];
};
export async function club<T>(path: string, body?: Record<string, unknown>) {
  return (await request<T>("/api/mini/club/" + path, body ? { method: "POST", body } : {})).data;
}
export const warn = (e: unknown) =>
  void Taro.showToast({ title: e instanceof Error ? e.message : "操作失败，请重试", icon: "none" });
export const go = (url: string) => void Taro.navigateTo({ url }).catch(warn);
export const yuan = (n: number) => "¥" + (n / 100).toFixed(2);
export const favorite = (kind: string, id: string, on: boolean) =>
  club<boolean>("favorite", { kind, id, on });
