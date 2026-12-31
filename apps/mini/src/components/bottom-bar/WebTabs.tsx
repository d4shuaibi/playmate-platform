import { LoginModal } from "../login-modal/LoginModal";
import { useEffect, useState } from "react";
import { getRole, subscribeRoleChange } from "../../utils/role";
import { USER_TAB_PATHS } from "../../utils/tab-nav";
import { BottomBar, type BottomBarKey } from "./BottomBar";
import { View, Text } from "@tarojs/components";
import { getToken } from "../../utils/session";
import Taro from "@tarojs/taro";
import "./bottom-bar.scss";

const currentPath = () => window.location.hash.split("?")[0].slice(2) || USER_TAB_PATHS[0];

// 只给没有独立标题栏的 H5 内页补标题，保留已有的返回路径。
const pageTitles: Record<string, string> = {
  guide: "下单必看",
  announcements: "平台公告",
  checkout: "确认订单",
  offer: "确认订单",
  withdraw: "提现与押金",
  "worker-hub": "打手中心",
  "order-detail": "订单详情",
  "worker-order-detail": "订单详情",
  agreement: "协议说明"
};

const publicPages = new Set([
  "goods-detail",
  "workers",
  "guide",
  "customer-service",
  "agreement",
  "announcements"
]);

export function WebTabs() {
  const [path, setPath] = useState(currentPath);
  const [role, setRole] = useState(getRole);
  useEffect(() => subscribeRoleChange(setRole), []);
  useEffect(() => {
    const update = () => setPath(currentPath());
    // switchTab 使用 history API，不一定触发 hashchange。
    Taro.eventCenter.on("__afterTaroRouterChange", update);
    window.addEventListener("hashchange", update);
    return () => {
      window.removeEventListener("hashchange", update);
      Taro.eventCenter.off("__afterTaroRouterChange", update);
    };
  }, []);
  const keys: BottomBarKey[] = ["home", role === "worker" ? "income" : "category", "orders", "me"];
  const active = keys[USER_TAB_PATHS.findIndex((tab) => tab === path)];
  if (active) return <BottomBar role={role} activeKey={active} />;
  const page = path.split("/")[1];
  const home = () => void Taro.switchTab({ url: "/pages/home-user/index" });
  if (!getToken() && !publicPages.has(page)) {
    return (
      <View className="webGuest">
        <Text>此页面需要使用微信登录。</Text>
        <LoginModal visible onClose={home} />
        <View className="flow-action" onClick={home}>
          回到首页
        </View>
      </View>
    );
  }
  if (
    [
      "customer-service",
      "worker-join",
      "worker-join-progress",
      "home-worker",
      "worker-orders",
      "income",
      "worker-income-detail",
      "worker-income-history"
    ].includes(page)
  )
    return null;
  const back = () => (Taro.getCurrentPages().length > 1 ? void Taro.navigateBack() : home());
  return (
    <>
      {pageTitles[page] && <View className="webPageTitle">{pageTitles[page]}</View>}
      <View className="webBack" aria-label="返回" onClick={back}>
        ‹
      </View>
    </>
  );
}
