import { View, Text, Checkbox, CheckboxGroup } from "@tarojs/components";
import Taro, { useDidShow } from "@tarojs/taro";
import { useEffect, useState } from "react";
import AgreementPage from "../../pages/agreement/index";
import "./age-gate.scss";

const AGE_STORAGE_KEY =
  __APP_ENV__ === "development" ? "cloud.dev.playmate.age.ok" : "playmate.age.ok";

const hasConfirmed = () => {
  try {
    return Taro.getStorageSync(AGE_STORAGE_KEY) === true;
  } catch {
    return false;
  }
};

const setTabBarHidden = (hidden: boolean) => {
  const page = Taro.getCurrentInstance().page as
    | { getTabBar?: () => { setHidden?: (next: boolean) => void } }
    | undefined;
  page?.getTabBar?.()?.setHidden?.(hidden);
};

/** 首次进入前确认已满 18 周岁，并同意用户协议。 */
export const AgeGate = () => {
  const [confirmed, setConfirmed] = useState(() => hasConfirmed());
  const [checked, setChecked] = useState(false);
  const [reading, setReading] = useState(false);

  useDidShow(() => {
    setConfirmed(hasConfirmed());
  });

  useEffect(() => {
    if (confirmed) {
      setTabBarHidden(false);
      return;
    }
    setTabBarHidden(true);
    const timer = setTimeout(() => setTabBarHidden(true), 50);
    return () => clearTimeout(timer);
  }, [confirmed]);

  if (confirmed) {
    return null;
  }

  const handleConfirm = () => {
    if (!checked) {
      void Taro.showToast({ title: "请先勾选并确认已满18周岁", icon: "none" });
      return;
    }
    try {
      Taro.setStorageSync(AGE_STORAGE_KEY, true);
    } catch {
      void Taro.showToast({ title: "确认失败，请重试", icon: "none" });
      return;
    }
    setConfirmed(true);
  };

  const handleExit = () => {
    if (process.env.TARO_ENV === "h5") {
      window.location.replace("about:blank");
      return;
    }
    void Taro.exitMiniProgram().catch(() => {
      void Taro.showToast({ title: "请手动关闭小程序", icon: "none" });
    });
  };

  if (reading) {
    return (
      <View className="ageGate ageGate--doc">
        <View className="ageGate__docBar">
          <Text className="ageGate__docBack" onClick={() => setReading(false)}>
            返回
          </Text>
          <Text className="ageGate__docTitle">用户服务协议与隐私说明</Text>
        </View>
        <AgreementPage />
      </View>
    );
  }

  return (
    <View className="ageGate">
      <View className="ageGate__mask" />
      <View className="ageGate__card">
        <Text className="ageGate__brand">澜动电竞</Text>
        <Text className="ageGate__title">未满18岁禁止下单</Text>
        <Text className="ageGate__copy">
          为保障您的合法权益，请先阅读并同意协议，并确认本人已满18周岁后再进入。
        </Text>
        <View className="ageGate__checkRow">
          <CheckboxGroup onChange={(event) => setChecked(event.detail.value.includes("age"))}>
            <Checkbox value="age" checked={checked} color="#a78bfa" />
          </CheckboxGroup>
          <Text className="ageGate__checkText">
            <Text onClick={() => setChecked((prev) => !prev)}>我已阅读并同意</Text>
            <Text className="ageGate__link" onClick={() => setReading(true)}>
              《用户服务协议与隐私说明》
            </Text>
            <Text onClick={() => setChecked((prev) => !prev)}>，并确认本人已满18周岁。</Text>
          </Text>
        </View>
        <View className="ageGate__enter" onClick={handleConfirm}>
          <Text className="ageGate__enterText">确认进入</Text>
        </View>
        <Text className="ageGate__exit" onClick={handleExit}>
          未满18岁退出
        </Text>
      </View>
    </View>
  );
};
