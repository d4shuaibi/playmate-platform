import Taro from "@tarojs/taro";
import { getToken, setStoredSession, type MiniUserSession } from "./session";

export type AppRole = "user" | "worker";

type WorkerPermissionPayload = {
  hasWorkerPermission?: boolean;
};

const ROLE_STORAGE_KEY =
  __APP_ENV__ === "development" ? "cloud.dev.playmate.role" : "playmate.role";
const LEGACY_TOKEN_STORAGE_KEY =
  __APP_ENV__ === "development" ? "cloud.dev.playmate.token" : "playmate.token";
const WORKER_PERMISSION_STORAGE_KEY =
  __APP_ENV__ === "development"
    ? "cloud.dev.playmate.worker.permission"
    : "playmate.worker.permission";

/** 启动时迁移旧版仅 token 字符串的存储 */
const migrateLegacyTokenIfNeeded = () => {
  const legacy = Taro.getStorageSync(LEGACY_TOKEN_STORAGE_KEY) as unknown;
  if (typeof legacy === "string" && legacy.length > 0) {
    const next: MiniUserSession = {
      accessToken: legacy,
      refreshToken: "",
      expiresAt: Date.now() + 2 * 60 * 60 * 1000,
      tokenType: "Bearer",
      role: "user"
    };
    setStoredSession(next);
    Taro.removeStorageSync(LEGACY_TOKEN_STORAGE_KEY);
  }
};

migrateLegacyTokenIfNeeded();

type RoleListener = (role: AppRole) => void;

const roleListeners = new Set<RoleListener>();

export const getRole = (): AppRole => {
  const tokenFromSession = getToken();
  if (!tokenFromSession) {
    return "user";
  }

  const roleFromStorage = Taro.getStorageSync(ROLE_STORAGE_KEY) as unknown;
  if (roleFromStorage === "worker") {
    return "worker";
  }

  return "user";
};

/** 身份写入后通知已缓存的 tab 页立刻切换内容，避免只依赖 useDidShow。 */
export const subscribeRoleChange = (listener: RoleListener) => {
  roleListeners.add(listener);
  return () => {
    roleListeners.delete(listener);
  };
};

export const setRole = (role: AppRole) => {
  Taro.setStorageSync(ROLE_STORAGE_KEY, role);
  const nextRole = getRole();
  roleListeners.forEach((listener) => listener(nextRole));
};

export const getWorkerPermission = () => {
  const tokenFromSession = getToken();
  if (!tokenFromSession) {
    return false;
  }

  const workerPermission = Taro.getStorageSync(WORKER_PERMISSION_STORAGE_KEY) as unknown;
  return workerPermission === true;
};

export const setWorkerPermission = (hasPermission: boolean) => {
  Taro.setStorageSync(WORKER_PERMISSION_STORAGE_KEY, hasPermission);
};

export const resolveWorkerPermission = (payload: WorkerPermissionPayload) => {
  return payload.hasWorkerPermission === true;
};

/** 兼容旧调用：写入 token，角色默认 user */
export const setToken = (token: string) => {
  setStoredSession({
    accessToken: token,
    refreshToken: "",
    expiresAt: Date.now() + 2 * 60 * 60 * 1000,
    tokenType: "Bearer",
    role: "user"
  });
};

export { getToken } from "./session";
