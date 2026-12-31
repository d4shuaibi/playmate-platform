import { ConfigProvider } from "antd";
import { AppRouter } from "./app/router";
import zhCN from "antd/locale/zh_CN";

export const App = () => (
  <ConfigProvider
    wave={{ disabled: true }}
    locale={zhCN}
    theme={{
      token: {
        colorPrimary: "#6451e9",
        colorInfo: "#6451e9",
        colorLink: "#5847d5",
        colorText: "#191e33",
        colorTextSecondary: "#677089",
        colorBorder: "#dce0ed",
        colorBorderSecondary: "#e9ebf3",
        colorBgLayout: "#f5f6fb",
        borderRadius: 11,
        borderRadiusLG: 16,
        controlHeight: 37,
        fontFamily: 'Inter, "PingFang SC", "Microsoft YaHei", system-ui, sans-serif',
        boxShadowSecondary: "0 8px 36px rgba(37,35,76,.11)"
      },
      components: {
        Table: {
          headerBg: "#f7f8fc",
          headerColor: "#5d667f",
          headerSplitColor: "transparent",
          rowHoverBg: "#f6f5ff",
          cellPaddingBlock: 15
        },
        Button: {
          borderRadius: 12,
          borderRadiusLG: 14,
          borderRadiusSM: 8,
          primaryShadow: "0 3px 8px #5847d524",
          defaultShadow: "0 1px 2px #10182808",
          fontWeight: 500
        },
        Card: { headerHeight: 58, headerFontSize: 16 },
        Tabs: { inkBarColor: "#6755ed", itemSelectedColor: "#5847d5" },
        Select: {
          optionSelectedBg: "#efedff",
          optionSelectedColor: "#5143bc",
          optionActiveBg: "#f7f7fb"
        },
        Input: { activeShadow: "0 0 0 3px #6755ed16" }
      }
    }}
  >
    <AppRouter />
  </ConfigProvider>
);
