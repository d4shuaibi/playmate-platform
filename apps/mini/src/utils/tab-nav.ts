import { checkWorkerAccess } from "../services/worker-access";
import Taro from "@tarojs/taro";
import { getRole, getToken, setRole, setWorkerPermission, type AppRole } from "./role";

export const USER_TAB_PATHS = [
  "pages/home-user/index",
  "pages/category/index",
  "pages/orders/index",
  "pages/me/index"
] as const;

/** 打手端主入口复用同一组原生 tab 页，保证 switchTab 切换方式与老板端一致。 */
const WORKER_TAB_ALIAS: Record<string, string> = {
  "pages/home-worker/index": "pages/home-user/index",
  "pages/income/index": "pages/category/index",
  "pages/worker-orders/index": "pages/orders/index"
};

export type CategoryTabIntent = {
  keyword?: string;
  categoryId?: string;
  gamePlatform?: string;
  gameName?: string;
  sort?: string;
};

let categoryIntent: CategoryTabIntent | null = null;
let ordersTabIntent: string | null = null;

const normalizePath = (url: string) => url.replace(/^\//, "").split("?")[0] ?? "";

export const isUserTabPath = (url: string) =>
  (USER_TAB_PATHS as readonly string[]).includes(normalizePath(url));

const parseQuery = (url: string) => {
  const query = url.split("?")[1] ?? "";
  const result: Record<string, string> = {};
  if (!query) return result;
  for (const part of query.split("&")) {
    if (!part) continue;
    const [rawKey, rawValue = ""] = part.split("=");
    const key = decodeURIComponent(rawKey ?? "");
    if (!key) continue;
    result[key] = decodeURIComponent(rawValue);
  }
  return result;
};

const rememberTabIntent = (url: string) => {
  const path = normalizePath(url);
  const query = parseQuery(url);
  if (path === "pages/category/index") {
    categoryIntent = {
      keyword: query.keyword,
      categoryId: query.categoryId,
      gamePlatform: query.gamePlatform,
      gameName: query.gameName,
      sort: query.sort
    };
  }
  if (path === "pages/orders/index" && query.tab) {
    ordersTabIntent = query.tab;
  }
};

export const consumeCategoryTabIntent = () => {
  const next = categoryIntent;
  categoryIntent = null;
  return next;
};

export const peekOrdersTabIntent = () => ordersTabIntent;

export const consumeOrdersTabIntent = () => {
  const next = ordersTabIntent;
  ordersTabIntent = null;
  return next;
};

export const resolveTabPath = (url: string) => {
  const path = normalizePath(url);
  return WORKER_TAB_ALIAS[path] ?? path;
};

/** 切换老板/打手身份后进入对应首页，并同步原生底栏。 */
export const openRoleHome = async (role: AppRole) => {
  const previous = getRole();
  if (role === "worker") {
    if (!getToken()) throw new Error("请先登录");
    await checkWorkerAccess();
  }
  setRole(role);
  try {
    await Taro.switchTab({ url: "/pages/home-user/index" });
  } catch (error) {
    setRole(previous);
    throw error;
  }
  if (role === "worker" && getRole() === role) setWorkerPermission(true);
};

const WINDOW_BG = "#0b0c10";

/** 跳转前先把窗口底部涂成深色，避免页面切换时露出默认白底。 */
export const applyDarkWindowBackground = async () => {
  try {
    if (process.env.TARO_ENV === "h5") return;
    await Taro.setBackgroundColor({
      backgroundColor: WINDOW_BG,
      backgroundColorTop: WINDOW_BG,
      backgroundColorBottom: WINDOW_BG
    });
  } catch {
    /* 低版本基础库忽略 */
  }
};

const withLeadingSlash = (url: string) => (url.startsWith("/") ? url : `/${url}`);

export const navigateToPage = async (url: string) => {
  await applyDarkWindowBackground();
  await Taro.navigateTo({ url: withLeadingSlash(url) });
};

export const redirectToPage = async (url: string) => {
  await applyDarkWindowBackground();
  await Taro.redirectTo({ url: withLeadingSlash(url) });
};

/** 打开页面：四个主入口走 switchTab，避免 navigateTo 动画和重复建页。 */
export const openAppPage = async (url: string) => {
  const path = resolveTabPath(url);
  if (isUserTabPath(path)) {
    rememberTabIntent(`/${path}${url.includes("?") ? `?${url.split("?")[1]}` : ""}`);
    await Taro.switchTab({ url: `/${path}` });
    return;
  }
  await navigateToPage(url);
};
