import Taro from "@tarojs/taro";
import { fetchMiniBanners, fetchMiniNotices } from "../services/home-content";
import { fetchMiniMe } from "../services/mini-me";
import { fetchMiniOrders } from "../services/orders";
import { fetchMiniProductCategories, fetchMiniProducts } from "../services/products";
import { getRole } from "./role";
import { getToken } from "./session";

/** 预热下一个页面的 WebView。该接口是回调风格，开发者工具里也可能直接返回空。 */
export const preloadNextWebview = () => {
  try {
    if (process.env.TARO_ENV === "h5") return;
    Taro.preloadWebview?.({
      fail: () => undefined
    });
  } catch {
    // 预热失败不影响页面打开。
  }
};

export const prefetchUserTabData = () => {
  void fetchMiniProductCategories().catch(() => undefined);
  void fetchMiniProducts().catch(() => undefined);
  void fetchMiniBanners().catch(() => undefined);
  void fetchMiniNotices().catch(() => undefined);

  if (getToken() && getRole() !== "worker") {
    void fetchMiniOrders({ page: 1, pageSize: 50 }).catch(() => undefined);
    void fetchMiniMe().catch(() => undefined);
  }

  preloadNextWebview();
};
