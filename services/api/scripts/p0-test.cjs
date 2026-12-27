// Build the API first. Only runs against a disposable local MySQL test schema.
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { PrismaClient } = require("@prisma/client");
const { ProductService } = require("../dist/modules/product/product.service");
const { OrderService } = require("../dist/modules/order/order.service");
const url = new URL(process.env.DATABASE_URL);
assert.equal(url.hostname, "127.0.0.1");
assert.equal(url.pathname, "/playmate_test");
const { Reflector } = require("@nestjs/core");
const { OrderController } = require("../dist/modules/order/order.controller");
const { AdminPermissionGuard } = require("../dist/modules/auth/admin-permission.guard");
const guard = new AdminPermissionGuard(new Reflector());
const check = (name) =>
  guard.canActivate({
    getHandler: () => OrderController.prototype[name],
    getClass: () => OrderController,
    switchToHttp: () => ({
      getRequest: () => ({ adminAuth: { permissions: ["order.read", "order.dispatch"] } })
    })
  });
for (const key of ["workers", "assign", "unassign", "resolve"]) assert.equal(check(key), true);
for (const key of ["approveRefund", "rejectRefund", "cancel"]) assert.throws(() => check(key));
const db = new PrismaClient();
async function run() {
  const catalog = new ProductService(db),
    orders = new OrderService(catalog, db, {
      matchesMerchant: (info) => info.appid === "qa-app" && info.mchid === "qa-merchant"
    });
  const { AdminAuthService } = require("../dist/modules/auth/admin-auth.service");
  const auth = new AdminAuthService(db);
  const account = {
    name: "测试",
    username: randomUUID(),
    role: "customer_service",
    passwordHash: require("node:crypto").randomBytes(32).toString("hex")
  };
  assert.equal((await auth.createAdminManager(account)).data.role, "customer_service");
  assert.equal(
    (await auth.createAdminManager({ ...account, username: randomUUID(), role: "owner" })).code,
    400
  );
  const id = randomUUID(),
    boss = id + "b",
    a = id + "a",
    b = id + "c";
  const ok = (r) => {
    assert.equal(r.code, 0, r.message);
    return r.data;
  };
  const denied = (r) => assert.notEqual(r.code, 0);
  await db.user.createMany({
    data: [boss, a, b].map((id, i) => ({ id, wechatOpenId: id, nickname: "玩家" + i }))
  });
  await db.workerAccount.createMany({
    data: [a, b].map((userId) => ({
      userId,
      realName: "测试",
      phone: userId,
      assessmentType: "fps"
    }))
  });
  const publicName = "打手" + id.slice(0, 8);
  await db.workerPublicProfile.create({
    data: { workerNickname: publicName, worker: { connect: { userId: b } } }
  });
  await db.productCategory.create({ data: { id, name: id, createdBy: boss } });
  await db.product.create({
    data: {
      id,
      categoryId: id,
      categoryName: id,
      name: id,
      imageUrl: "test",
      price: 99,
      createdBy: boss,
      soldOut: true
    }
  });
  for (const userId of [a, b])
    await db.workerAccount.update({
      where: { userId },
      data: { services: { create: { productId: id, gameName: "三角洲行动", gamePlatform: "pc" } } }
    });
  const input = {
    productId: id,
    price: 99,
    rules: ok(await catalog.getProduct(id)).rules,
    accepted: true,
    gameId: "test",
    region: "微信",
    note: "地图"
  };
  const create = (changes = {}) => orders.createMiniOrder(boss, { ...input, ...changes });
  denied(await create());
  await db.product.update({ where: { id }, data: { soldOut: false } });
  for (const bad of [
    { region: " " },
    { gameId: "" },
    { accepted: false },
    { price: 1 },
    { rules: "" }
  ])
    denied(await create(bad));
  const order = ok(await create()),
    oid = order.id;
  const fresh = async () => ok(await orders.getOrder(oid));
  const assign = async (w) => orders.assignOrderToWorker(oid, w, (await fresh()).revision);
  denied(await assign(a));
  // 走当前支付回调的订单、付款人、币种和金额校验，不连接微信。
  const payment = {
    appid: "qa-app",
    mchid: "qa-merchant",
    out_trade_no: oid,
    transaction_id: randomUUID(),
    trade_state: "SUCCESS",
    amount: { total: 9900, currency: "CNY" },
    payer: { openid: boss }
  };
  assert.equal(await orders.applyPaymentResult(payment), true);
  assert.equal(await orders.applyPaymentResult(payment), true);
  const revision = (await fresh()).revision;
  const race = await Promise.allSettled(
    [a, b].map((w) => orders.assignOrderToWorker(oid, w, revision))
  );
  assert.equal(race.filter((r) => r.status === "fulfilled" && r.value.code === 0).length, 1);
  const winner = (await fresh()).assignedWorkerId;
  ok(await orders.unassignOrder(oid, (await fresh()).revision));
  denied(await orders.startWorkerOrder(winner, oid));
  ok(await assign(a));
  assert.equal(ok(await orders.getWorkerOrder(a, oid)).region, "微信");
  denied(await orders.decline(b, oid, "拒绝"));
  assert.equal(ok(await orders.dispatchWorkers()).find((w) => w.userId === a).active, 1);
  ok(await orders.decline(a, oid, "区服不匹配"));
  assert.equal((await fresh()).assignedWorkerId, "");
  assert.ok(
    ok(
      await orders.listOrders({ queue: "unassigned", keyword: (await fresh()).orderNo })
    ).items.some((r) => r.id === oid)
  );
  assert.match((await fresh()).dispatchLog, /区服不匹配/);
  ok(await assign(a));
  ok(await orders.startWorkerOrder(a, oid));
  ok(await assign(b));
  denied(await orders.workerConfirmComplete(a, oid));
  denied(await orders.getWorkerOrder(a, oid));
  assert.equal(ok(await orders.getMiniOrder(boss, oid)).workerName, publicName);
  ok(await orders.requestRefundMini(boss, oid));
  denied(await assign(a));
  denied(await orders.startWorkerOrder(b, oid));
  ok(await orders.rejectRefundAdmin(oid));
  ok(await orders.startWorkerOrder(b, oid));
  denied(await orders.workerConfirmComplete(b, oid));
  await orders.begin(b, oid, false);
  await orders.begin(boss, oid, true);
  const review = { kind: "review", rating: 5, text: "完成" },
    complaint = { kind: "complaint", text: "反馈" };
  denied(await orders.feedback(boss, oid, review));
  denied(await orders.workerConfirmComplete(b, oid));
  denied(await orders.workerConfirmComplete(b, oid, { note: "无图", images: [] }));
  ok(
    await orders.workerConfirmComplete(b, oid, {
      note: "完成",
      images: [
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lFoAAAAASUVORK5CYII="
      ]
    })
  );
  denied(await orders.evidence(oid, "0", a));
  assert.match(ok(await orders.evidence(oid, "0", boss)), /^data:image/);
  denied(await orders.dispute(a, oid, "冒用"));
  ok(await orders.dispute(boss, oid, "交付有误"));
  denied(await orders.confirmCloseOrderMini(boss, oid));
  assert.equal((await fresh()).status, "pendingDone");
  assert.ok(
    ok(await orders.listOrders({ queue: "disputes", keyword: (await fresh()).orderNo })).items
      .length
  );
  ok(await orders.settleDispute(oid, "已补交"));
  assert.equal((await fresh()).status, "pendingDone");
  ok(await orders.confirmCloseOrderMini(boss, oid));
  denied(await orders.feedback(a, oid, complaint));
  ok(await orders.feedback(boss, oid, review));
  denied(await orders.feedback(boss, oid, review));
  ok(await orders.feedback(boss, oid, complaint));
  denied(await orders.feedback(boss, oid, complaint));
  assert.ok(
    ok(
      await orders.listOrders({ queue: "complaints", keyword: (await fresh()).orderNo })
    ).items.some((r) => r.id === oid)
  );
  ok(await orders.resolveComplaint(oid, "已核实"));
  denied(await orders.resolveComplaint(oid, "重复"));
  assert.equal(ok(await orders.getMiniOrder(boss, oid)).resolution, "已核实");
  assert.equal(ok(await orders.getWorkerOrder(b, oid)).complaint, undefined);
  assert.equal(ok(await catalog.listProducts({ categoryId: id })).items[0].sales, 1);
  console.log("P0 order regression passed");
}
run()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
