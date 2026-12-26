import Taro from "@tarojs/taro";
import { miniEnv } from "../config/env";
import { apiPaths } from "./api-paths";
import { getRole, setRole, setWorkerPermission } from "../utils/role";
import {
  clearStoredSession,
  getRefreshToken,
  getStoredSession,
  getToken,
  isAccessTokenExpired,
  setStoredSession
} from "../utils/session";

type ApiResponse<TData> = {
  code: number;
  message: string;
  data: TData;
};

type RequestOptions = {
  method?: "GET" | "POST" | "PATCH";
  body?: unknown;
  /** 为 true 时不带 Authorization */
  skipAuth?: boolean;
};

type RequestInnerOptions = RequestOptions & {
  __retried401?: boolean;
};

type RefreshResponse = {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  tokenType: "Bearer";
  role: "user" | "worker";
};

const useCloud =
  process.env.TARO_ENV === "weapp" && __APP_ENV__ === "production" && !!__CLOUD_ENV_ID__;

/** 底层发送，生产走 callContainer，开发走 Taro.request */
const sendRequest = async <TData>(
  path: string,
  method: string,
  header: Record<string, string>,
  body: unknown
): Promise<{ statusCode: number; data: TData }> => {
  if (useCloud) {
    try {
      const res = await Taro.cloud.callContainer<TData>({
        path,
        method: method as "GET" | "POST" | "PATCH",
        header: { ...header, "X-WX-SERVICE": __CLOUD_SERVICE_NAME__ },
        data: body
      });
      return res;
    } catch (err: unknown) {
      console.error("[http] callContainer ERROR", method, path.split("?")[0]);
      throw err;
    }
  }

  const url = `${miniEnv.apiBaseUrl}${path}`;
  try {
    const res = await Taro.request<TData>({
      url,
      method: method as "GET" | "POST" | "PATCH",
      data: body,
      header
    });
    return res;
  } catch (error: unknown) {
    const err = error as { errMsg?: string; message?: string };
    const detail = err.errMsg ?? err.message ?? String(error);
    throw new Error(`网络请求失败：${detail}。请求地址：${url}`);
  }
};

let refreshTask: Promise<boolean> | null = null;
let lastAuthExpiredNotifyAt = 0;

const handleAuthExpired = async () => {
  clearStoredSession();
  setRole("user");

  const now = Date.now();
  if (now - lastAuthExpiredNotifyAt > 5000) {
    lastAuthExpiredNotifyAt = now;
    void Taro.showToast({ title: "登录已过期，请重新登录", icon: "none" });
  }

  const pages = Taro.getCurrentPages();
  const currentRoute = pages[pages.length - 1]?.route;
  if (currentRoute !== "pages/home-user/index") {
    void Taro.reLaunch({ url: "/pages/home-user/index" }).catch(() => undefined);
  }
};

const refreshAccessTokenIfNeeded = async (force = false) => {
  const session = getStoredSession();
  if (!session) return false;

  if (!force && !isAccessTokenExpired()) {
    return true;
  }

  if (refreshTask) {
    return refreshTask;
  }

  refreshTask = (async () => {
    try {
      const refreshToken = getRefreshToken();
      if (!refreshToken) {
        await handleAuthExpired();
        return false;
      }

      const refreshRes = await sendRequest<ApiResponse<RefreshResponse>>(
        apiPaths.miniRefresh,
        "POST",
        { "Content-Type": "application/json" },
        { refreshToken }
      );

      const payload = refreshRes.data;
      if (!payload || payload.code !== 0 || !payload.data?.accessToken) {
        await handleAuthExpired();
        return false;
      }

      setStoredSession({
        accessToken: payload.data.accessToken,
        refreshToken: payload.data.refreshToken,
        expiresAt: Date.now() + payload.data.expiresIn * 1000,
        tokenType: payload.data.tokenType,
        role: payload.data.role
      });
      return true;
    } catch {
      await handleAuthExpired();
      return false;
    } finally {
      refreshTask = null;
    }
  })();

  return refreshTask;
};

/**
 * 统一 HTTP：业务成功码 code === 0；已登录时携带 Authorization。
 * 生产环境走微信云托管 callContainer，开发环境走 Taro.request。
 */
export const request = async <TData>(
  path: string,
  options: RequestInnerOptions = {}
): Promise<ApiResponse<TData>> => {
  if (
    process.env.TARO_ENV === "h5" &&
    !options.skipAuth &&
    !getToken() &&
    !path.startsWith("/api/mini/public/")
  ) {
    throw new Error("网页版预览暂未开放登录");
  }
  if (options.skipAuth !== true) {
    if (getStoredSession() && !(await refreshAccessTokenIfNeeded(false)))
      throw new Error("登录已过期，请重新登录");
  }

  const header: Record<string, string> = {
    "Content-Type": "application/json"
  };

  const token = options.skipAuth === true ? "" : getToken();
  if (options.skipAuth !== true && token.length > 0) {
    header.Authorization = `Bearer ${token}`;
  }

  const response = await sendRequest<ApiResponse<TData>>(
    path,
    options.method ?? "GET",
    header,
    options.body
  );

  // 禁用是业务拒绝，不要刷新凭证或注销老板账号。忽略其他会话迟到的拒绝。
  if (
    response.statusCode === 403 &&
    response.data?.code === 40301 &&
    (path.startsWith("/api/worker/") ||
      /^\/api\/mini\/club\/worker-(hub|focus|case|push)/.test(path) ||
      path === "/api/mini/earnings")
  ) {
    const message = response.data.message || "当前账号暂无打手权限";
    if (token && getToken() === token) {
      setWorkerPermission(false);
      if (getRole() === "worker") {
        setRole("user");
        const url = "/pages/home-user/index";
        void Taro.switchTab({ url })
          .catch(() => Taro.reLaunch({ url }))
          .catch(() => undefined);
        void Taro.showToast({ title: message, icon: "none", duration: 3000 });
      }
    }
    throw new Error(message);
  }
  // 401/403 先尝试刷新 token 后重试一次：
  // - 401：access token 过期
  // - 403：token 里的 role 过时（如审核通过后 role 从 user 升为 worker，旧 token 还是 user）
  if (
    response.statusCode &&
    (response.statusCode === 401 || response.statusCode === 403) &&
    options.skipAuth !== true &&
    options.__retried401 !== true
  ) {
    const refreshed = await refreshAccessTokenIfNeeded(true);
    if (refreshed) {
      return request<TData>(path, { ...options, __retried401: true });
    }
  }

  if (response.statusCode && response.statusCode >= 400) {
    if (path === "/api/mini/earnings" && typeof response.data?.message === "string")
      throw new Error(response.data.message);
    if (
      path.startsWith("/api/mini/worker-join/") &&
      [400, 503].includes(response.statusCode) &&
      typeof response.data?.message === "string"
    )
      throw new Error(response.data.message);
    throw new Error(`HTTP ${response.statusCode}：${path}`);
  }

  const payload = response.data;
  if (!payload || typeof payload.code !== "number") {
    throw new Error("响应格式异常");
  }

  if (payload.code === 401 && options.skipAuth !== true && options.__retried401 !== true) {
    const refreshed = await refreshAccessTokenIfNeeded(true);
    if (refreshed) {
      return request<TData>(path, { ...options, __retried401: true });
    }
  }

  if (payload.code !== 0) {
    throw new Error(payload.message || "请求失败");
  }

  return payload;
};
