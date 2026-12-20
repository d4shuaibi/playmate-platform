import Taro from "@tarojs/taro";

export const USER_TAB_PATHS = [
  "pages/home-user/index",
  "pages/category/index",
  "pages/orders/index",
  "pages/me/index"
] as const;

export type CategoryTabIntent = {
  keyword?: string;
  categoryId?: string;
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

/** 打开页面：用户端四个主入口走 switchTab，避免 navigateTo 动画和重复建页。 */
export const openAppPage = async (url: string) => {
  const path = normalizePath(url);
  if (isUserTabPath(path)) {
    rememberTabIntent(url.startsWith("/") ? url : `/${url}`);
    await Taro.switchTab({ url: `/${path}` });
    return;
  }
  await Taro.navigateTo({ url: url.startsWith("/") ? url : `/${url}` });
};
