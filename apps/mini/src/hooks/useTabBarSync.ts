import { useEffect, useState } from "react";
import Taro, { useDidShow, useReady } from "@tarojs/taro";
import { getRole, subscribeRoleChange, type AppRole } from "../utils/role";
import { preloadNextWebview } from "../utils/tab-prefetch";
import { applyDarkWindowBackground } from "../utils/tab-nav";

const TAB_INDEX: Record<string, number> = {
  "pages/home-user/index": 0,
  "pages/category/index": 1,
  "pages/orders/index": 2,
  "pages/me/index": 3
};

type CustomTabBar = {
  setData?: (data: Record<string, unknown>) => void;
  syncRole?: (role: AppRole) => void;
};

const currentRoute = () =>
  (Taro.getCurrentInstance().router?.path ?? "").replace(/^\//, "").split("?")[0] ?? "";

const getCustomTabBar = (): CustomTabBar | undefined => {
  const page = Taro.getCurrentInstance().page as { getTabBar?: () => CustomTabBar } | undefined;
  return page?.getTabBar?.();
};

const syncCustomTabBar = (role: AppRole) => {
  const tabBar = getCustomTabBar();
  if (!tabBar) {
    return;
  }
  tabBar.syncRole?.(role);
  tabBar.setData?.({
    selected: TAB_INDEX[currentRoute()] ?? 0,
    role
  });
};

/** 四个主入口页共用自定义 tabBar；身份变化时同步文案和选中态。 */
export const useTabBarSync = () => {
  const [role, setRoleState] = useState<AppRole>(() => getRole());

  useEffect(() => {
    return subscribeRoleChange((nextRole) => {
      setRoleState((prev) => (prev === nextRole ? prev : nextRole));
      syncCustomTabBar(nextRole);
    });
  }, []);

  useDidShow(() => {
    void applyDarkWindowBackground();
    const nextRole = getRole();
    setRoleState((prev) => (prev === nextRole ? prev : nextRole));
    syncCustomTabBar(nextRole);
  });

  useReady(() => {
    syncCustomTabBar(getRole());
    preloadNextWebview();
  });

  return role;
};
