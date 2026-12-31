import { useTabDrag } from "./hooks/useTabDrag";
import { finishLogin } from "./services/official";
import { watchWorkerAccess } from "./services/worker-access";
import { PropsWithChildren, useRef, useEffect } from "react";
import Taro, { useLaunch, useDidShow, useDidHide } from "@tarojs/taro";
import { setRole } from "./utils/role";
import { prefetchUserTabData } from "./utils/tab-prefetch";
import { applyDarkWindowBackground } from "./utils/tab-nav";
import { AgeGate } from "./components/age-gate/AgeGate";
import { WebTabs } from "./components/bottom-bar/WebTabs";
import "./app.scss";

const App = ({ children }: PropsWithChildren) => {
  useTabDrag();
  const stop = useRef<(() => void) | null>(null);
  useDidShow(() => {
    stop.current?.();
    stop.current = watchWorkerAccess();
  });
  useDidHide(() => {
    stop.current?.();
    stop.current = null;
  });
  useEffect(() => () => stop.current?.(), []);
  useLaunch((options) => {
    if (process.env.TARO_ENV === "h5") void finishLogin();
    // 每次进入小程序默认回到用户端。
    if (process.env.TARO_ENV !== "h5") setRole("user");

    if (process.env.TARO_ENV === "weapp" && __APP_ENV__ === "production" && __CLOUD_ENV_ID__) {
      Taro.cloud.init({ env: __CLOUD_ENV_ID__ });
    }

    void applyDarkWindowBackground();
    prefetchUserTabData();

    // 保存广告/渠道 clickId 供登录上报
    const query = options.query ?? {};
    const clickId =
      (query.clickId as string | undefined) ||
      (query.gdt_vid as string | undefined) ||
      (query.qz_gdt as string | undefined);
    if (clickId) {
      void Taro.setStorage({ key: "playmate.clickId", data: String(clickId) });
    }
  });

  return (
    <>
      {/* H5 路由通过最后一个子元素识别当前页，全局浮层必须放在页面前。 */}
      {process.env.TARO_ENV === "h5" && (
        <>
          <AgeGate />
          <WebTabs />
        </>
      )}
      {children}
      {process.env.TARO_ENV !== "h5" && <AgeGate />}
    </>
  );
};

export default App;
