import Taro from "@tarojs/taro";
import { request } from "./http";
import { setStoredSession, type MiniUserSession } from "../utils/session";
import { setRole } from "../utils/role";

const key = "landong.official.pending";
export const inWechat = () =>
  process.env.TARO_ENV === "h5" && /MicroMessenger/i.test(navigator.userAgent);
type Config = { origin: string; login: boolean; pay: boolean };
export async function officialConfig() {
  const { data } = await request<Config>("/api/auth/official/config", { skipAuth: true });
  if (!data.login || data.origin !== location.origin)
    throw Error("请从已配置网页授权的服务号菜单进入");
  return data;
}
let navigating = false;
export async function beginLogin() {
  if (navigating) return;
  navigating = true;
  try {
    if (!inWechat()) throw Error("请在微信中打开此页面");
    await officialConfig();
    const { data } = await request<{ url: string; state: string; verifier: string }>(
      "/api/auth/official/start",
      { method: "POST", skipAuth: true }
    );
    if (new URL(data.url).origin !== "https://open.weixin.qq.com") throw Error("授权地址无效");
    sessionStorage.setItem(
      key,
      JSON.stringify({ state: data.state, verifier: data.verifier, back: location.hash })
    );
    location.assign(data.url);
  } catch (e) {
    navigating = false;
    void Taro.showToast({ icon: "none", title: e instanceof Error ? e.message : "授权暂不可用" });
  }
}

let handling = false;
export async function finishLogin() {
  if (handling) return;
  const params = new URLSearchParams(location.search);
  if (!params.has("state")) return;
  handling = true;
  const state = params.get("state"),
    code = params.get("code");
  history.replaceState(history.state, "", location.pathname + location.hash);
  try {
    const pending = JSON.parse(sessionStorage.getItem(key) || "null");
    if (!state || !pending || pending.state !== state) throw Error("授权已失效，请重新登录");
    sessionStorage.removeItem(key);
    if (!code) throw Error("已取消登录");
    const { data } = await request<MiniUserSession & { expiresIn: number }>(
      "/api/auth/official/login",
      {
        method: "POST",
        skipAuth: true,
        body: { state, code, verifier: pending.verifier }
      }
    );
    if (!data.accessToken || !data.refreshToken || !data.expiresIn) throw Error("登录失败");
    setStoredSession({ ...data, expiresAt: Date.now() + data.expiresIn * 1000 });
    // 服务号登录默认进入用户身份，工作台仍由服务端再次校验。
    setRole("user");
    const back = /^#\/pages\/[a-z-]+\/index(\?|$)/.test(pending.back)
      ? pending.back
      : "#/pages/home-user/index";
    history.replaceState(history.state, "", "/" + back);
    location.reload();
  } catch (e) {
    void Taro.showToast({ icon: "none", title: e instanceof Error ? e.message : "请重新登录" });
  }
}
