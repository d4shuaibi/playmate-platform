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
    "pages/worker-hub/index",
    "pages/worker-order-detail/index",
    "pages/income/index",
    "pages/withdraw/index",
    "pages/worker-income-history/index",
    "pages/worker-income-detail/index",
    "pages/worker-join/index",
    "pages/worker-join-progress/index",
    "pages/me/index",
    "pages/agreement/index",
    "pages/checkout/index",
    ...(process.env.TARO_ENV === "h5" ? ["pages/offer/index"] : []),
    "pages/worker-picker/index",
    "pages/workers/index",
    "pages/club/index",
    "pages/inbox/index",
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
    navigationBarTextStyle: "white",
    handleWebviewPreload: "static"
  },
  usingComponents: {},
  tabBar: {
    custom: true,
    color: "#9ca3af",
    selectedColor: "#a78bfa",
    backgroundColor: "#090a0e",
    borderStyle: "black",
    list: [
      {
        pagePath: "pages/home-user/index",
        text: "首页",
        iconPath: "assets/tab/home.png",
        selectedIconPath: "assets/tab/home-active.png"
      },
      {
        pagePath: "pages/category/index",
        text: "分类",
        iconPath: "assets/tab/category.png",
        selectedIconPath: "assets/tab/category-active.png"
      },
      {
        pagePath: "pages/orders/index",
        text: "订单",
        iconPath: "assets/tab/orders.png",
        selectedIconPath: "assets/tab/orders-active.png"
      },
      {
        pagePath: "pages/me/index",
        text: "我的",
        iconPath: "assets/tab/me.png",
        selectedIconPath: "assets/tab/me-active.png"
      }
    ]
  }
});
