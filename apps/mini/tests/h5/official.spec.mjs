import { test, expect } from "@playwright/test";

test.use({ userAgent: "Mozilla/5.0 MicroMessenger/8.0" });
const session = {
  accessToken: "test-access",
  refreshToken: "test-refresh",
  expiresAt: Date.now() + 3600000,
  tokenType: "Bearer",
  role: "user"
};
const order = {
  id: "demo",
  status: "pendingPay",
  serviceTitle: "测试",
  orderNo: "TEST-1",
  amount: 100,
  paidAmount: 0,
  deliveries: [],
  progress: [],
  refundStatus: "none",
  coverImage: "",
  revision: "1"
};
const start = {
  url: "https://open.weixin.qq.com/connect/oauth2/authorize?state=test",
  state: "test",
  verifier: "browser-only"
};
let requests = [],
  errors = [],
  enabled = true,
  paid = false;
test.beforeEach(async ({ page }) => {
  requests = [];
  errors = [];
  enabled = true;
  paid = false;
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(() => {
    if (location.protocol === "about:") return;
    localStorage.setItem("playmate.age.ok", JSON.stringify({ data: true }));
  });
  await page.route("**/api/**", async (route) => {
    const req = route.request(),
      url = new URL(req.url()),
      path = url.pathname;
    requests.push({
      path,
      method: req.method(),
      body: req.postData(),
      token: req.headers().authorization
    });
    const data = {
      "/api/auth/official/config": { origin: url.origin, login: true, pay: enabled },
      "/api/auth/official/start": start,
      "/api/auth/official/login": { ...session, expiresIn: 3600 },
      "/api/mini/products/p1": {
        id: "p1",
        price: 100,
        gamePlatform: "pc",
        gameName: "三角洲行动",
        name: "服务",
        rules: "规则",
        descriptionLines: [],
        notices: [],
        heroImages: [],
        badges: [],
        imageUrl: ""
      },
      "/api/mini/club/worker-policy": { hours: 24 },
      "/api/mini/club/wallet": { coupons: [] },
      "/api/mini/orders/game-account/p1": { gameId: "buyer1", region: "微信区" },
      "/api/mini/orders": order,
      "/api/worker/access": { allowed: true },
      "/api/worker/orders/demo": { ...order, status: "pendingTake", workerStage: "pool" },
      "/api/mini/me": { userId: "demo", nickname: "已授权账户", walletBalance: 0, orderCounts: {} },
      "/api/mini/orders/demo": paid ? { ...order, status: "pendingTake", paidAmount: 100 } : order,
      "/api/mini/orders/demo/wechat-prepay": {
        mockPaid: false,
        payment: {
          appId: "wxb305607ad977cac4",
          package: "prepay_id=test",
          nonceStr: "abc",
          timeStamp: "100",
          signType: "RSA",
          paySign: "local"
        }
      },
      "/api/mini/orders/demo/sync-pay-state": {
        ...order,
        status: paid ? "pendingTake" : "pendingPay"
      }
    }[path] ?? { items: [], total: 0 };
    await route.fulfill({ json: { code: 0, data } });
  });
});
test.afterEach(() => expect(errors).toEqual([]));
test("微信授权返回原页面并清除临时凭据", async ({ page }) => {
  await page.route("https://open.weixin.qq.com/**", (r) => r.fulfill({ body: "local oauth" }));
  await page.goto("/#/pages/me/index");
  const origin = new URL(page.url()).origin;
  await page.getByText("登录/注册").click();
  await page.getByText("同意并微信登录", { exact: true }).click();
  await page.waitForURL("https://open.weixin.qq.com/**");
  await page.goto(origin + "/?code=once&state=test");
  await expect(page.getByText("已授权账户")).toBeVisible();
  expect(page.url()).toBe(origin + "/#/pages/me/index");
  expect(requests.filter((r) => r.path.endsWith("/login"))).toHaveLength(1);
  expect(await page.evaluate(() => sessionStorage.getItem("landong.official.pending"))).toBeNull();
  expect(
    requests.some((r) => r.path === "/api/mini/me" && r.token === "Bearer test-access")
  ).toBeTruthy();
});
test("拒绝非本浏览器发起的回调", async ({ page }) => {
  await page.goto("/?state=wrong&code=untrusted");
  await expect(page.locator(".userHome")).toBeVisible();
  expect(requests.some((r) => r.path.endsWith("/login"))).toBeFalsy();
  expect(page.url()).not.toContain("code=");
});
for (const scenario of ["closed", "success", "cancel", "pending"])
  test("服务号支付 " + scenario, async ({ page }) => {
    enabled = scenario !== "closed";
    paid = false;
    await page.addInitScript(
      ({ session, scenario }) => {
        localStorage.setItem("playmate.wechat.user", JSON.stringify({ data: session }));
        window.WeixinJSBridge = {
          invoke(name, args, done) {
            window.invoked = [name, args];
            done({
              err_msg: "get_brand_wcpay_request:" + (scenario === "cancel" ? "cancel" : "ok")
            });
          }
        };
      },
      { session, scenario }
    );
    await page.goto("/#/pages/order-detail/index?id=demo");
    await page.locator(".orderDetail__payBtn").click({ timeout: 4000 });
    paid = scenario === "success";
    await page.getByText("确认支付", { exact: true }).click({ timeout: 3000 });
    if (!enabled) {
      await expect(page.getByText("服务号收款暂未开放")).toBeVisible();
      expect(requests.some((r) => r.path.endsWith("wechat-prepay"))).toBeFalsy();
      return;
    }
    await expect
      .poll(() => requests.filter((r) => r.path.endsWith("sync-pay-state")).length)
      .toBe(scenario === "pending" ? 3 : 1);
    const [name, args] = await page.evaluate(() => window.invoked);
    expect(name).toBe("getBrandWCPayRequest");
    expect(args.appId).toBe("wxb305607ad977cac4");
    if (paid) await expect(page.locator(".orderDetail__payBtn")).toHaveCount(0);
    else {
      await expect(page.locator(".orderDetail__payBtn")).toBeVisible();
      await expect(
        page.getByText(scenario === "cancel" ? "已取消支付" : /支付结果确认中/)
      ).toBeVisible();
    }
  });

for (const active of [true, false])
  test("确认页提交与支付开关 " + active, async ({ page }) => {
    enabled = active;
    await page.addInitScript((s) => {
      localStorage.setItem("playmate.wechat.user", JSON.stringify({ data: s }));
      window.WeixinJSBridge = {
        invoke(name, args, done) {
          done({ err_msg: "get_brand_wcpay_request:cancel" });
        }
      };
    }, session);
    await page.goto("/#/pages/checkout/index?id=p1");
    await page.getByText(/我已满18周岁.*24小时/).click({ timeout: 4000 });
    await page.getByText(/立即支付 ·/).click({ timeout: 4000 });
    if (!active) {
      await expect(page.getByText("服务号收款暂未开放")).toBeVisible();
      expect(
        requests.some((r) => r.path === "/api/mini/orders" && r.method === "POST")
      ).toBeFalsy();
    } else {
      await expect(page).toHaveURL(/order-detail.*id=demo/);
      const orders = requests.filter((r) => r.path === "/api/mini/orders" && r.method === "POST");
      expect(orders).toHaveLength(1);
      expect(JSON.parse(orders[0].body)).toMatchObject({
        accepted: true,
        gameId: "buyer1",
        region: "微信区",
        productId: "p1",
        autoHours: 24
      });
      expect(requests.some((r) => r.path.endsWith("/wechat-prepay"))).toBeTruthy();
    }
  });
test("服务号派单消息打开前先核验打手权限", async ({ page }) => {
  await page.addInitScript(
    (s) => localStorage.setItem("playmate.wechat.user", JSON.stringify({ data: s })),
    session
  );
  await page.goto("/#/pages/me/index?workerOrder=demo");
  await expect(page).toHaveURL(/worker-order-detail.*id=demo/);
  expect(requests.some((r) => r.path === "/api/worker/access")).toBeTruthy();
});

for (const channel of ["jsapi", "code"])
  test("客服专属链接 " + channel, async ({ page }) => {
    await page.addInitScript((s) => {
      localStorage.setItem("playmate.wechat.user", JSON.stringify({ data: s }));
      window.WeixinJSBridge = {
        invoke(name, args, done) {
          done({ err_msg: "get_brand_wcpay_request:ok" });
        }
      };
    }, session);
    let claim,
      reported = false;
    await page.route("**/api/mini/club/offer/**", async (route) => {
      const req = route.request(),
        body = req.postDataJSON(),
        action = req.url().split("/").pop();
      if (action === "claim") {
        claim = body;
        paid = channel === "jsapi";
      }
      if (action === "report") reported = body.tx === "123456789012345678";
      await route.fulfill({
        json: {
          code: 0,
          data:
            action === "claim"
              ? { id: "demo" }
              : action === "read"
                ? {
                    channel,
                    priceFen: 10000,
                    discountFen: 1000,
                    title: "开单测试",
                    rules: "QA规则",
                    hours: 24,
                    expiresAt: new Date().toISOString(),
                    reported,
                    ...(claim ? { orderId: "demo", status: "pendingPay", orderNo: "QA" } : {})
                  }
                : true
        }
      });
    });
    await page.goto("/#/pages/offer/index?token=test");
    await expect(page.getByText("开单测试")).toBeVisible();
    await page.getByRole("textbox", { name: "游戏 ID（必填）" }).fill("player");
    await page.getByRole("textbox", { name: "区服（必填）" }).fill("微信区");
    await page.locator("taro-checkbox-core").first().click();
    await page.getByText(/确认订单并查看公司收款码|确认并微信支付/).click({ timeout: 3000 });
    await expect.poll(() => claim?.total).toBe(9000);
    expect(claim.token).toBe("test");
    if (channel === "code") {
      await page
        .getByRole("textbox", { name: "微信账单详情里的交易单号" })
        .fill("123456789012345678");
      await page.getByText("我已付款，提交核对").click();
      await expect(page.getByText(/已申报/)).toBeVisible();
      expect(requests.some((x) => x.path.endsWith("wechat-prepay"))).toBeFalsy();
    } else
      await expect.poll(() => requests.some((x) => x.path.endsWith("sync-pay-state"))).toBeTruthy();
  });
