export default defineAppConfig({
  // 微信云托管配置，Taro AppConfig 未声明该扩展字段。
  ...{ cloud: true },
  lazyCodeLoading: "requiredComponents",
  pages: [
    "pages/home-user/index",
    "pages/home-worker/index",
    "pages/category/index",
    "pages/goods-detail/index",
    "pages/customer-service/index",
    "pages/orders/index",
    "pages/order-detail/index",
    "pages/worker-orders/index",
    "pages/worker-order-detail/index",
    "pages/income/index",
    "pages/worker-income-history/index",
    "pages/worker-income-detail/index",
    "pages/worker-join/index",
    "pages/worker-join-progress/index",
    "pages/me/index",
    "pages/agreement/index",
    "pages/checkout/index",
    "pages/guide/index",
    "pages/announcements/index",
    "pages/blank/index"
  ],
  window: {
    backgroundTextStyle: "light",
    backgroundColor: "#0b0c10",
    backgroundColorContent: "#0b0c10",
    backgroundColorTop: "#0b0c10",
    backgroundColorBottom: "#0b0c10",
    navigationBarBackgroundColor: "#0b0c10",
    navigationBarTitleText: "澜动电竞",
    navigationBarTextStyle: "white"
  }
});
