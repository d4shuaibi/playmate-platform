const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { PrismaClient } = require("@prisma/client");
const {
  ClubMiniController,
  ClubAdminController
} = require("../dist/modules/order/club.controller");
const { ProductService } = require("../dist/modules/product/product.service");
const { OrderService } = require("../dist/modules/order/order.service");
const { OrderAlerts } = require("../dist/modules/order/order-alerts");
const { AdminPermissionGuard } = require("../dist/modules/auth/admin-permission.guard");
const { Reflector } = require("@nestjs/core");
const url = new URL(process.env.DATABASE_URL);
assert.equal(url.hostname, "127.0.0.1");
assert.equal(url.pathname, "/playmate_growth_test");
test("客服仅能处理工单，不可查看榜单或修改福利", () => {
  const guard = new AdminPermissionGuard(new Reflector());
  const check = (name) =>
    guard.canActivate({
      getHandler: () => ClubAdminController.prototype[name],
      getClass: () => ClubAdminController,
      switchToHttp: () => ({
        getRequest: () => ({ adminAuth: { permissions: ["order.read", "order.dispatch"] } })
      })
    });
  for (const name of ["list", "answer"]) assert.equal(check(name), true);
  for (const name of ["read", "save", "rankings"]) assert.throws(() => check(name));
});
test("收藏、工单、邀请与优惠结单退款闭环", async (t) => {
  const db = new PrismaClient();
  t.after(() => db.$disconnect());
  const catalog = new ProductService(db),
    orders = new OrderService(catalog, db, null);
  const admin = new ClubAdminController(db),
    mini = new ClubMiniController(db, null);
  const boss = randomUUID(),
    friend = randomUUID(),
    worker = randomUUID(),
    id = randomUUID(),
    staff = { adminAuth: { sub: "qa" } };
  const req = (sub) => ({ miniAuth: { sub } }),
    buyer = req(boss),
    inviter = req(friend);
  const ok = (r) => {
    assert.equal(r.code, 0, r.message);
    return r.data;
  };
  await db.user.createMany({
    data: [boss, friend, worker].map((id) => ({ id, wechatOpenId: id }))
  });
  await db.productCategory.create({ data: { id, name: id, createdBy: boss } });
  await db.product.create({
    data: {
      id,
      categoryId: id,
      categoryName: id,
      name: id,
      imageUrl: "test",
      price: 100,
      createdBy: boss
    }
  });
  await db.workerAccount.create({
    data: {
      id: worker,
      userId: worker,
      realName: "private",
      phone: "private",
      assessmentType: "fps",
      presenceMode: "online",
      services: { create: { productId: id, gameName: "三角洲行动", gamePlatform: "pc" } },
      publicProfile: {
        create: {
          workerNickname: id.slice(0, 8),
          album: ["https://example.test/api/files/public/qa"]
        }
      }
    }
  });
  await admin.save(staff, {});
  const cfg = ok(await admin.read());
  assert.equal(cfg.enabled, false);
  assert.equal(cfg.coupon, 0);
  await assert.rejects(mini.reward(buyer, { kind: "welcome" }));
  await admin.save(staff, {
    enabled: true,
    days: 7,
    campaign: "夏日",
    coupon: 1000,
    minimum: 5000,
    welcome: 500,
    welcomeMinimum: 3000,
    pointsPerYuan: 2,
    invitePoints: 80,
    inviteMinimum: 8000,
    exchangePoints: 100,
    exchangeFen: 100,
    silver: 8000,
    gold: 20000
  });
  const wallet = async (r = buyer) => ok(await mini.wallet(r));
  const code = (await wallet(inviter)).code;
  await assert.rejects(mini.reward(inviter, { kind: "bind", code }));
  await mini.reward(buyer, { kind: "bind", code });
  await mini.reward(buyer, { kind: "welcome" });
  await assert.rejects(mini.reward(buyer, { kind: "welcome" }));
  await mini.reward(buyer, { kind: "claim" });
  const c = (await wallet()).coupons.find((c) => c.amount === 1000);
  await mini.favorite(buyer, { kind: "worker", id: worker, on: true });
  await mini.favorite(buyer, { kind: "product", id, on: true });
  assert.equal(ok(await mini.products(buyer))[0].id, id);
  assert.equal(ok(await mini.products(inviter)).length, 0);
  const item = ok(await mini.workers(buyer, { mode: "favorites" })).items[0];
  assert.equal(item.id, worker);
  assert.equal(item.products[0].id, id);
  assert.equal("realName" in item, false);
  assert.equal(ok(await mini.workers(buyer, { id: worker })).items[0].album.length, 1);
  const input = {
    appointment: new Date(Date.now() + 3600000).toISOString(),
    productId: id,
    price: 100,
    gameId: "QA",
    region: "微信",
    accepted: true,
    autoHours: 24,
    preferredWorkerId: worker,
    rules: ok(await catalog.getProduct(id)).rules,
    couponId: c.id,
    discountFen: 1000
  };
  await assert.rejects(orders.createMiniOrder(friend, input));
  await assert.rejects(orders.createMiniOrder(boss, { ...input, discountFen: 9999 }));
  const race = await Promise.allSettled([1, 2].map(() => orders.createMiniOrder(boss, input)));
  assert.equal(race.filter((r) => r.status === "fulfilled").length, 1);
  const cancel = ok(race.find((r) => r.status === "fulfilled").value);
  ok(await orders.cancelOrderAdmin(cancel.id));
  const order = ok(await orders.createMiniOrder(boss, input)),
    oid = order.id;
  assert.equal(order.appointment, input.appointment);
  assert.equal(order.autoHours, 24);
  const { PublicServiceController } = require("../dist/modules/order/club.controller");
  const visitors = new PublicServiceController(db, { verifyAccessToken: () => ({ sub: worker }) });
  assert.equal(ok(await visitors.product(id)).free, 1);
  assert.equal(
    ok(await visitors.product(id, { headers: { authorization: "Bearer self" } })).free,
    0
  );
  const guest = ok(await visitors.list({ id: worker })).items[0];
  assert.ok(guest && !guest.userId && !guest.phone && !guest.realName);
  assert.equal(ok(await mini.home(buyer)).online, 1);
  assert.equal(order.amount, 90);
  assert.equal(order.discountFen, 1000);
  await assert.rejects(mini.create(inviter, { orderId: oid, subject: "问题", text: "冒用" }));
  ok(await mini.create(buyer, { orderId: oid, subject: "服务", text: "请联系" }));
  const ticket = ok(await mini.list(buyer, {}))[0];
  await assert.rejects(mini.create(inviter, { id: ticket.id, text: "冒用" }));
  ok(await admin.answer(staff, { id: ticket.id, text: "已联系", close: true }));
  assert.equal(ok(await mini.list(buyer, {}))[0].messages.length, 2);
  await assert.rejects(mini.create(buyer, { id: ticket.id, text: "已关闭" }));
  process.env.WECHAT_OPENAPI_PROXY = "true";
  process.env.WECHAT_ORDER_TEMPLATE_ID = "mock";
  process.env.WECHAT_ORDER_TEMPLATE_FIELDS = '{"thing1":"title","phrase2":"status"}';
  const alerts = new OrderAlerts(db, null);
  const http = require("../dist/lib/https-json");
  const calls = [];
  t.mock.method(http, "httpsJson", async (url, options) => {
    calls.push(JSON.parse(options.body));
    return { errcode: 0 };
  });
  await assert.rejects(alerts.register(friend, oid, "mock"));
  await alerts.register(boss, oid, "mock");
  await orders.recordPayment(oid, randomUUID());
  await alerts.run();
  await alerts.run();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].touser, boss);
  await assert.rejects(mini.urge(inviter, { id: oid }));
  ok(await mini.urge(buyer, { id: oid }));
  await assert.rejects(mini.urge(buyer, { id: oid }));
  await alerts.register(boss, oid, "mock", "pendingDone");
  ok(await orders.startWorkerOrder(worker, oid));
  await orders.begin(worker, oid, false);
  await orders.begin(boss, oid, true);
  assert.equal(ok(await visitors.product(id)).free, 0);
  await alerts.run();
  assert.equal(calls.length, 1);
  ok(
    await orders.workerConfirmComplete(worker, oid, {
      note: "完成",
      images: [
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lFoAAAAASUVORK5CYII="
      ]
    })
  );
  await db.orderAlert.update({ where: { orderId: oid }, data: { nextAt: new Date(0) } });
  await alerts.run();
  assert.equal(calls.length, 2);
  ok(await orders.confirmCloseOrderMini(boss, oid));
  assert.equal(ok(await visitors.list({ id: worker })).items[0].acceptance, 100);
  assert.equal(ok(await mini.home(buyer)).partner.id, worker);
  const credit = await db.workerCredit.findUnique({ where: { orderId: oid } });
  assert.equal(Number(credit.gross), 10000);
  assert.equal(Number(credit.fee), 2000);
  assert.equal((await wallet()).level, "银牌会员");
  assert.equal((await wallet()).points, 180);
  assert.equal((await wallet(inviter)).points, 80);
  ok(await mini.reward(buyer, { kind: "exchange", cost: 100, value: 100, code: randomUUID() }));
  assert.equal((await wallet()).points, 80);
  ok(await orders.feedback(boss, oid, { kind: "review", rating: 5, text: "好" }));
  assert.equal(ok(await mini.workers(buyer, { mode: "recent" })).items[0].id, worker);
  assert.equal(ok(await mini.workers(buyer, { id: worker })).reviews[0].rating, 5);
  const month = new Date(Date.now() + 28800000).toISOString().slice(0, 7);
  const ranks = ok(await admin.rankings(month));
  assert.equal(ranks.buyers.find((b) => b.id === boss).total, 90);
  assert.equal(ranks.workers.find((w) => w.id === worker).count, 1);
  ok(await orders.requestRefundMini(boss, oid));
  await db.bizOrder.update({ where: { id: oid }, data: { refundNo: oid } });
  await orders.finishRefund(oid, oid, randomUUID());
  await orders.finishRefund(oid, oid, randomUUID());
  assert.match(ok(await mini.returned(buyer, oid)), /已返还/);
  assert.equal((await wallet()).points, -100);
  assert.equal((await wallet()).spend, 0);
  assert.equal((await wallet(inviter)).points, 0);
  assert.ok((await wallet()).coupons.some((v) => v.id === c.id));
  assert.ok(!ok(await admin.rankings(month)).buyers.some((b) => b.id === boss));
  assert.equal(ok(await mini.workers(buyer, { mode: "recent" })).items.length, 0);
});
