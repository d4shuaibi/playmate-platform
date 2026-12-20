import Taro, { useDidShow, useReady } from "@tarojs/taro";
import { getRole } from "../utils/role";
import { preloadNextWebview } from "../utils/tab-prefetch";

/** 用户端显示原生 tabBar；打手端在「我的」页改用角色底栏。 */
export const useTabBarSync = () => {
  useDidShow(() => {
    if (getRole() === "worker") {
      void Taro.hideTabBar({ animation: false }).catch(() => undefined);
      return;
    }
    void Taro.showTabBar({ animation: false }).catch(() => undefined);
  });

  // 当前页首屏完成后再预热下一个 WebView，降低 tab 首次打开的等待。
  useReady(() => {
    preloadNextWebview();
  });
};
