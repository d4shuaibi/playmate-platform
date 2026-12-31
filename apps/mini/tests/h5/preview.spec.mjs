import { readFileSync } from "node:fs";
import { test, expect } from "@playwright/test";

const product = {
  id: "p1",
  gameName: "三角洲行动",
  gamePlatform: "pc",
  categoryId: "c1",
  categoryName: "组队",
  name: "组队服务",
  price: 75,
  sales: 3,
  badges: [],
  rules: "请先核对",
  imageUrl: "",
  heroImages: [],
  descriptionLines: ["服务说明"],
  notices: []
};
const me = { userId: "local", nickname: "预览用户", orderCounts: {}, walletBalance: 0 };
const errors = [];
test.beforeEach(async ({ page }) => {
  errors.length = 0;
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    // 缺少商品编号时，详情接口不能返回列表对象，否则金额等字段会缺失。
    if (path === "/api/mini/products/")
      return route.fulfill({ status: 404, json: { message: "商品不存在" } });
    if (path.startsWith("/api/mini/orders/game-account/"))
      return route.fulfill({ json: { code: 0, data: null } });
    const data = {
      "/api/mini/products": { items: [product], total: 1 },
      "/api/mini/product-categories": {
        items: [{ id: "c1", name: "组队", gamePlatform: "pc", gameName: "三角洲行动" }],
        total: 1
      },
      "/api/mini/products/p1": product,
      "/api/mini/public/product": { reviews: [], workers: [], good: 0, total: 0, free: 0 },
      "/api/mini/me": me,
      // 直达页面时，登录提示和页面请求可能同时加载。空结果也要保留各接口的字段。
      "/api/mini/club/wallet": { coupons: [] },
      "/api/mini/club/inbox": { events: [], unread: 0 },
      "/api/mini/club/worker-hub": { lines: [], stats: { policy: {} }, reviews: [], cases: [] },
      "/api/mini/club/home": { active: [], frequent: [] },
      "/api/mini/worker-join/progress": { status: "approved" },
      "/api/worker/access": { allowed: true },
      "/api/worker/workbench": { presence: "rest", pendingOrders: [], summary: {} },
      "/api/mini/club/worker-focus": {
        name: "测试打手",
        trend: [],
        work: [],
        amount: 0,
        monthIncome: 0
      },
      "/api/mini/public/workers": { items: [], reviews: [], more: false },
      "/api/mini/worker-join/id-card/upload": {
        url: "private:local",
        scan: { side: "front", manual: true }
      },
      "/api/mini/worker-join/assessment-options": { items: [{ value: "fps", label: "FPS" }] },
      "/api/mini/me/avatar/upload-url": { mode: "direct" },
      "/api/mini/me/avatar/upload": { url: "/avatar.png" },
      "/api/mini/banners": { items: [1, 2].map((id) => ({ id, title: "轮播" + id })) }
    }[path] ?? { items: [], total: 0 };
    if (/prepay|payment|auth\/mini\/login|orders$/.test(path) && request.method() === "POST")
      errors.push(path);
    await route.fulfill({ json: { code: 0, data } });
  });
});
test.afterEach(() => expect(errors).toEqual([]));

async function accepted(page, loggedIn = false) {
  await page.addInitScript((signed) => {
    if (location.protocol === "about:") return;
    localStorage.setItem("playmate.age.ok", JSON.stringify({ data: true }));
    if (signed)
      localStorage.setItem(
        "playmate.wechat.user",
        JSON.stringify({
          data: {
            accessToken: "local",
            refreshToken: "local",
            expiresAt: Date.now() + 3600000,
            tokenType: "Bearer",
            role: "user"
          }
        })
      );
  }, loggedIn);
}

test("年龄确认、协议和刷新", async ({ page }) => {
  await page.goto("/");
  await page.locator(".ageGate__enter").click();
  await expect(page.locator(".ageGate")).toBeVisible();
  await page.locator(".ageGate__link").click();
  await page.locator(".ageGate__docBack").click();
  await page.getByText("我已阅读并同意", { exact: true }).click();
  await page.locator(".ageGate__enter").click();
  await page.reload();
  await expect(page.locator(".userHome__serviceCard")).toBeVisible();
  await expect(page.locator(".ageGate")).toHaveCount(0);
});

for (const width of [320, 430])
  test("商品详情、返回和底栏 " + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 740 });
    await accepted(page);
    await page.goto("/");
    await page.locator(".userHome__serviceCard").first().tap();
    await expect(page.locator(".goodsDetail__orderBtn")).toBeVisible();
    await expect(page.locator(".bottom-bar")).toHaveCount(0);
    await page.locator(".goodsDetail__orderBtn").click();
    await expect(page).toHaveURL(/goods-detail.*id=p1/);
    await page.locator(".goodsDetail .loginModal__btn").click();
    if (width === 320) await page.goBack();
    else await page.locator(".webBack").click();
    for (const tab of ["分类", "订单", "我的", "首页"]) {
      await page.locator(".bottom-bar").getByText(tab).click();
      await expect(page.locator(".bottom-bar__item--active")).toHaveText(tab);
      if (tab === "订单") await page.getByText("知道了").click();
    }
    await expect(page.locator(".userHome__serviceCard")).toBeVisible();
  });

test("头像选择、带凭据上传和更新（隔离接口）", async ({ page }) => {
  await accepted(page, true);
  await page.goto("/#/pages/me/index");
  const picker = page.waitForEvent("filechooser");
  await page.locator(".mePage__avatarBtn").click();
  const uploaded = page.waitForRequest("**/api/mini/me/avatar/upload");
  const saved = page.waitForRequest(
    (r) => r.method() === "PATCH" && r.url().endsWith("/api/mini/me")
  );
  await (
    await picker
  ).setFiles({
    name: "avatar.png",
    mimeType: "image/png",
    buffer: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      "base64"
    )
  });
  const req = await uploaded;
  expect(req.headers().authorization).toBe("Bearer local");
  expect(req.postDataBuffer().includes(Buffer.from("PNG"))).toBeTruthy();
  expect((await saved).postDataJSON()).toMatchObject({ avatarUrl: "/avatar.png" });
});

test("老板和打手切换、刷新与退出工作台", async ({ page }) => {
  await accepted(page, true);
  await page.goto("/#/pages/me/index");
  await page.getByText("我是打手", { exact: true }).click();
  await expect(page.locator(".desk")).toBeVisible();
  await expect(page.locator(".bottom-bar__item--active")).toHaveText("工作台");
  await page.reload();
  await expect(page.locator(".desk")).toBeVisible();
  await page.locator(".bottom-bar").getByText("我的").click();
  await page.getByText("我是老板", { exact: true }).click();
  await expect(page.locator(".userHome")).toBeVisible();
  await expect(page.locator(".bottom-bar__item--active")).toHaveText("首页");
});

test("隔离上传仅使用像素图，检查证件授权和私有回执", async ({ page }) => {
  await accepted(page, true);
  await page.goto("/#/pages/worker-join/index");
  await page.locator(".workerJoin__idCardBox").first().click();
  const picker = page.waitForEvent("filechooser");
  await page.getByText("同意识别", { exact: true }).click();
  const sent = page.waitForRequest("**/api/mini/worker-join/id-card/upload");
  await (
    await picker
  ).setFiles({
    name: "pixel.png",
    mimeType: "image/png",
    buffer: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      "base64"
    )
  });
  const req = await sent;
  expect(req.headers().authorization).toBe("Bearer local");
  for (const field of ["consent", "yes", "side", "front", "PNG"])
    expect(req.postDataBuffer().includes(Buffer.from(field))).toBeTruthy();
  await expect(page.getByText(/人像面识别异常/)).toBeVisible();
});

const routes = [
  ...readFileSync("src/app.config.ts", "utf8").matchAll(/^    "(pages\/[a-z-]+\/index)"/gm)
].map((m) => m[1]);
test("游客打开缺少商品编号的确认订单页仍可返回首页", async ({ page }) => {
  await accepted(page);
  await page.goto("/#/pages/checkout/index");
  await expect(page.locator(".webGuest")).toBeVisible();
  await page.getByText("知道了", { exact: true }).click();
  await expect(page.locator(".userHome__serviceCard").first()).toBeVisible();
});

test("所有路由直达，游客访问受限页面显示说明", async ({ page }) => {
  test.setTimeout(60000);
  expect(routes).toHaveLength(26);
  await accepted(page);
  for (const path of routes) {
    await test.step(path, async () => {
      await page.goto("about:blank");
      await page.goto("/#/" + path + (/goods-detail|checkout/.test(path) ? "?id=p1" : ""));
      await expect(page.locator(".taro_page_show"), path).toBeVisible();
      const guest =
        !/^pages\/(home-user|category|goods-detail|customer-service|orders|me|agreement|workers|guide|announcements)\//.test(
          path
        );
      const redirects = {
        "worker-orders": "orders",
        "worker-order-detail": "orders",
        income: "home-user",
        withdraw: "me",
        "worker-income-history": "home-user",
        "worker-income-detail": "home-user"
      };
      const redirect = redirects[path.split("/")[1]];
      if (redirect) await expect(page).toHaveURL(new RegExp("/pages/" + redirect + "/index$"));
      else if (guest) await expect(page.locator(".webGuest")).toBeVisible();
      else await expect(page.locator(".taro_page_show")).not.toHaveText("");
    });
  }
});

test("商品直达与刷新，价格可见，返回首页", async ({ page }) => {
  await accepted(page);
  await page.goto("/#/pages/goods-detail/index?id=p1");
  await page.reload();
  await expect(page.locator(".goodsDetail__price")).toHaveText("¥75.00");
  await page.locator(".webBack").click();
  await expect(page.locator(".userHome")).toBeVisible();
});

test("分类浏览、打手列表和客服空状态", async ({ page }) => {
  await accepted(page);
  await page.goto("/#/pages/category/index");
  await page.locator(".categoryPage__buyBtn").first().click();
  await expect(page.locator(".goodsDetail__price")).toBeVisible();
  await page.locator(".goodsDetail__smallBtn").click();
  await expect(page.locator(".lc-chat")).toBeVisible();
  await page.getByText("人工客服", { exact: true }).click();
  await expect(page.getByText(/暂无可用客服/)).toBeVisible();
  await page.goto("/#/pages/workers/index");
  await expect(page.locator(".roster")).toBeVisible();
});

test("微信窗口拉宽再缩窄，内容、年龄弹窗和固定控件保持对齐", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".ageGate__card")).toBeVisible();
  for (const width of [375, 480, 960, 1736, 430]) {
    await page.setViewportSize({ width, height: 900 });
    const limit = Math.min(width, 480);
    const left = (width - limit) / 2;
    await expect
      .poll(() =>
        page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize))
      )
      .toBeCloseTo((20 * limit) / 375, 1);
    for (const selector of [
      ".userHome",
      ".bottom-bar",
      ".ageGate",
      ".ageGate__card",
      ".contactSupportFab"
    ]) {
      const box = await page.locator(selector).first().boundingBox();
      expect(box.x, selector).toBeGreaterThanOrEqual(left - 1);
      expect(box.x + box.width, selector).toBeLessThanOrEqual(left + limit + 1);
      if (selector === ".bottom-bar" || selector === ".ageGate") {
        expect(box.width).toBeCloseTo(limit, 0);
        expect(box.y + box.height).toBeCloseTo(900, 0);
      }
    }
  }
});

test.describe("桌面微信", () => {
  test.use({ isMobile: false, hasTouch: false, viewport: { width: 1736, height: 610 } });
  test("宽屏首次进入后可滚动，底栏保持居中", async ({ page }) => {
    await accepted(page);
    await page.goto("/");
    const card = page.locator(".userHome__serviceCard").first();
    await expect(card).toBeVisible();
    const start = await card.boundingBox();
    await page.mouse.move(860, 400);
    await page.mouse.wheel(0, 500);
    await expect.poll(async () => (await card.boundingBox()).y).toBeLessThan(start.y);
    const bar = await page.locator(".bottom-bar").boundingBox();
    expect(bar.x).toBeCloseTo(628, 0);
    expect(bar.width).toBeCloseTo(480, 0);
    expect(bar.y + bar.height).toBeCloseTo(610, 0);
  });
});

test("客服独立页面可以问答、查看人工客服并返回首页", async ({ page }, info) => {
  await accepted(page, true);
  await page.route("**/api/mini/customer-service/chat", (route) =>
    route.fulfill({
      json: {
        code: 0,
        data: { kind: "answer", answer: "请核对游戏平台。", product: null, evidence: [] }
      }
    })
  );
  await page.goto("/#/pages/home-user/index");
  await page.locator(".contactSupportFab").first().click();
  await expect(page).toHaveURL(/pages\/customer-service/);
  await expect(page.locator(".lc-topic")).toHaveCount(4);
  await expect(page.locator(".bottom-bar")).not.toBeVisible();
  await expect(page.locator(".lc-hero")).toBeInViewport();
  await page.screenshot({ path: info.outputPath("chat.png"), animations: "disabled" });
  await page.locator(".lc-topic").first().click();
  await expect(page.locator(".lc-bubble")).toContainText("请核对游戏平台");
  await page.locator(".lc-human").click();
  await page.locator(".lc-close").click();
  await expect(page.locator(".lc-mine")).toBeVisible();
  await page.locator(".lc-input input").fill("怎么申请退款？");
  await page.locator(".lc-send").click();
  await expect(page.locator(".lc-bubble")).toHaveCount(2);
  await page.locator(".lc-back").click();
  await expect(page.locator(".userHome__serviceCard").first()).toBeVisible();
});

test("客服悬浮球拖动不误触，缩放后仍可点击", async ({ page }) => {
  await accepted(page);
  await page.goto("/#/pages/home-user/index");
  const fab = page.locator(".contactSupportFab").first();
  await expect(fab).toBeVisible();
  const box = await fab.boundingBox();
  await page.mouse.move(box.x + 20, box.y + 20);
  await page.mouse.down();
  await page.mouse.move(80, 200, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => (await fab.boundingBox()).x).toBeCloseTo(60, 0);
  await expect(page).toHaveURL(/home-user/);
  await page.setViewportSize({ width: 1200, height: 600 });
  await expect.poll(async () => (await fab.boundingBox()).x).toBeGreaterThan(360);
  await page.setViewportSize({ width: 320, height: 600 });
  await expect(fab).toBeInViewport({ ratio: 1 });
  const touch = await page.context().newCDPSession(page);
  const current = await fab.boundingBox();
  await touch.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x: current.x + 16, y: current.y + 16 }]
  });
  await touch.send("Input.dispatchTouchEvent", {
    type: "touchMove",
    touchPoints: [{ x: 170, y: 320 }]
  });
  await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await expect.poll(async () => (await fab.boundingBox()).x).toBeCloseTo(154, -1);
  await fab.tap();
  await expect(page.locator(".lc-chat")).toBeVisible();
});

test("首页分类可拖动，拖完不误选，再点击可选中", async ({ page }) => {
  await accepted(page);
  const items = Array.from({ length: 12 }, (_, i) => ({
    id: "c" + i, name: "端游 · 搜撤协作" + i, gamePlatform: "pc", gameName: "三角洲行动"
  }));
  await page.route("**/api/mini/product-categories*", route =>
    route.fulfill({ json: { code: 0, data: { items, total: items.length } } })
  );
  await page.goto("/");
  const bar = page.locator(".userHome__tabsScroll");
  await expect(bar.locator(".userHome__tab")).toHaveCount(13);
  const box = await bar.boundingBox();
  const y = box.y + box.height / 2;
  await page.mouse.move(300, y);
  await page.mouse.down();
  await page.mouse.move(80, y, { steps: 8 });
  await page.mouse.up();
  await expect.poll(() => bar.evaluate(node => node.scrollLeft)).toBeGreaterThan(180);
  await expect(bar.locator(".userHome__tab--active")).toHaveText("全部类型");
  const next = bar.locator(".userHome__tab").nth(3);
  await next.click();
  await expect(next).toHaveClass(/userHome__tab--active/);
});

test("订单状态横向拖动不误切，松开后可筛选", async ({ page }) => {
  await accepted(page, true);
  await page.goto("/#/pages/orders/index");
  const bar = page.locator(".ordersPage__tabs");
  await expect(bar).toBeVisible();
  const box = await bar.boundingBox();
  const y = box.y + box.height / 2;
  await page.mouse.move(295, y);
  await page.mouse.down();
  await page.mouse.move(65, y, { steps: 10 });
  await page.mouse.up();
  await expect.poll(() => bar.evaluate(node => node.scrollLeft)).toBeGreaterThan(160);
  await expect(bar.locator(".ordersPage__tab--active")).toContainText("全部");
  await bar.locator("#order-tab-pendingTake").click();
  await expect(bar.locator(".ordersPage__tab--active")).toContainText("待接单");
});
