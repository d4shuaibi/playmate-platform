import serviceIcon from "../../assets/font/ui-service.svg";
import { QueryParams } from "../../utils/query-params";
import { View, Text, Image } from "@tarojs/components";
import Taro from "@tarojs/taro";
import { useState } from "react";
import { isUserTabPath, openAppPage } from "../../utils/tab-nav";
import { CustomerServicePage } from "../../pages/customer-service/index";
import "./contact-support.scss";

type ContactSupportFabProps = {
  /** 来源页标识，透传给客服页用于展示咨询上下文 */
  from: string;
  role?: string;
  bizId?: string;
};

export const ContactSupportFab = ({ from, role, bizId }: ContactSupportFabProps) => {
  const route = Taro.getCurrentInstance().router?.path ?? "";
  const sitsOnNativeTabBar = isUserTabPath(route);
  const [panelOpen, setPanelOpen] = useState(false);

  const handleClick = () => {
    if (sitsOnNativeTabBar) {
      setPanelOpen(true);
      return;
    }
    const query = new QueryParams();
    query.set("from", from);
    if (role) query.set("role", role);
    if (bizId) query.set("id", bizId);
    void openAppPage(`/pages/customer-service/index?${query.toString()}`);
  };

  if (panelOpen) {
    return (
      <CustomerServicePage
        embedded
        from={from}
        role={role}
        bizId={bizId}
        onBack={() => setPanelOpen(false)}
      />
    );
  }

  return (
    <View
      className={`contactSupportFab ${sitsOnNativeTabBar ? "contactSupportFab--tab" : ""}`}
      onClick={handleClick}
      aria-label="联系客服"
    >
      <Image src={serviceIcon} mode="aspectFit" className="contactSupportFab__icon" />
      <Text className="contactSupportFab__text">客服</Text>
    </View>
  );
};
