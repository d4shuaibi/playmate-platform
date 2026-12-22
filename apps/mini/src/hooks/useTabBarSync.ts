import { useEffect, useState } from "react";
import Taro, { useDidShow, useReady } from "@tarojs/taro";
import { getRole, subscribeRoleChange, type AppRole } from "../utils/role";
import { preloadNextWebview } from "../utils/tab-prefetch";
import { applyDarkWindowBackground } from "../utils/tab-nav";

// 多个缓存页会同时收到身份变化。相同身份只更新一次，失败时允许下一次显示重试。
let synced: AppRole | undefined;
let generation = 0;
const syncNativeTabBar = (role: AppRole) => {
  if (synced === role) return;
  synced = role;
  const id = ++generation;
  const labels = role === "worker" ? ["工作台", "收益"] : ["首页", "分类"];
  void Promise.all(labels.map(async (text, index) => Taro.setTabBarItem({ index, text }))).catch(
    () => {
      if (id === generation) synced = undefined;
    }
  );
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
    applyDarkWindowBackground();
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
