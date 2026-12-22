import { useEffect, useState } from "react";
import Taro, { useDidShow, useReady } from "@tarojs/taro";
import { getRole, subscribeRoleChange, type AppRole } from "../utils/role";
import { preloadNextWebview } from "../utils/tab-prefetch";

const syncNativeTabBar = (role: AppRole) => {
  const labels = role === "worker" ? ["工作台", "收益"] : ["首页", "分类"];
  labels.forEach((text, index) => {
    try {
      void Promise.resolve(Taro.setTabBarItem({ index, text })).catch(() => undefined);
    } catch {
      // Retry on page ready or next show.
    }
  });
  try {
    void Promise.resolve(Taro.showTabBar({ animation: false })).catch(() => undefined);
  } catch {
    /* 同上 */
  }
};

/** 四个主入口页共用原生 tabBar；身份变化时同步内容和文案。 */
export const useTabBarSync = () => {
  const [role, setRoleState] = useState<AppRole>(() => getRole());

  useEffect(() => {
    return subscribeRoleChange((nextRole) => {
      setRoleState((prev) => (prev === nextRole ? prev : nextRole));
      syncNativeTabBar(nextRole);
    });
  }, []);

  useDidShow(() => {
    const nextRole = getRole();
    setRoleState((prev) => (prev === nextRole ? prev : nextRole));
    syncNativeTabBar(nextRole);
  });

  useReady(() => {
    syncNativeTabBar(getRole());
    preloadNextWebview();
  });

  return role;
};
