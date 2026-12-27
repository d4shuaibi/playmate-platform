const USER_LIST = [
  {
    pagePath: "/pages/home-user/index",
    text: "首页",
    iconPath: "/assets/tab/home.png",
    selectedIconPath: "/assets/tab/home-active.png"
  },
  {
    pagePath: "/pages/category/index",
    text: "分类",
    iconPath: "/assets/tab/category.png",
    selectedIconPath: "/assets/tab/category-active.png"
  },
  {
    pagePath: "/pages/orders/index",
    text: "订单",
    iconPath: "/assets/tab/orders.png",
    selectedIconPath: "/assets/tab/orders-active.png"
  },
  {
    pagePath: "/pages/me/index",
    text: "我的",
    iconPath: "/assets/tab/me.png",
    selectedIconPath: "/assets/tab/me-active.png"
  }
];

const readStorage = (key) => {
  try {
    return wx.getStorageSync(key);
  } catch (e) {
    return "";
  }
};

const hasToken = () => {
  const keys = ["playmate.wechat.user", "cloud.dev.playmate.wechat.user"];
  for (let i = 0; i < keys.length; i += 1) {
    const session = readStorage(keys[i]);
    if (session && typeof session === "object" && session.accessToken) {
      return true;
    }
  }
  return false;
};

const readRole = () => {
  if (!hasToken()) {
    return "user";
  }
  const keys = ["playmate.role", "cloud.dev.playmate.role"];
  for (let i = 0; i < keys.length; i += 1) {
    if (readStorage(keys[i]) === "worker") {
      return "worker";
    }
  }
  return "user";
};

const buildList = (role) => {
  if (role !== "worker") {
    return USER_LIST;
  }
  return USER_LIST.map((item, index) => {
    if (index === 0) {
      return Object.assign({}, item, { text: "工作台" });
    }
    if (index === 1) {
      return Object.assign({}, item, { text: "收益" });
    }
    return item;
  });
};

Component({
  data: {
    selected: 0,
    role: "user",
    hidden: false,
    list: USER_LIST
  },
  lifetimes: {
    attached() {
      this.syncRole(readRole());
    }
  },
  pageLifetimes: {
    show() {
      this.syncRole(readRole());
    }
  },
  methods: {
    syncRole(role) {
      const nextRole = role === "worker" ? "worker" : "user";
      this.setData({
        role: nextRole,
        list: buildList(nextRole)
      });
    },
    setHidden(hidden) {
      this.setData({ hidden: !!hidden });
    },
    onSwitch(event) {
      const path = event.currentTarget.dataset.path;
      const index = Number(event.currentTarget.dataset.index);
      if (!path || index === this.data.selected) {
        return;
      }
      wx.switchTab({ url: path });
    }
  }
});
