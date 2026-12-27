const assert = require("node:assert/strict"),
  { test } = require("node:test"),
  { randomUUID } = require("node:crypto"),
  { PrismaClient } = require("@prisma/client"),
  { OrderService } = require("../dist/modules/order/order.service"),
  { WithdrawalsService } = require("../dist/modules/worker/withdrawals.service"),
  { FinanceController } = require("../dist/modules/worker/withdrawals.controller"),
  { nextMonday } = require("../dist/modules/worker/worker-ledger");
test("打手资料、开工、提醒、争议拦截、自动验收、晋级及退出权限", async (t) => {
  const url = new URL(process.env.DATABASE_URL);
  assert.equal(url.hostname, "127.0.0.1");
  assert.equal(url.pathname, "/playmate_finance_test");
  const db = new PrismaClient(),
    orders = new OrderService(null, db, null),
    fin = new WithdrawalsService(db),
    fc = new FinanceController(fin, db);
  t.after(() => db.$disconnect());
  const boss = randomUUID(),
    w = randomUUID(),
    owner = { adminAuth: { role: "owner", sub: "owner" } };
  await db.user.createMany({ data: [boss, w].map((id) => ({ id, wechatOpenId: id })) });
  await db.workerAccount.create({
    data: { userId: w, realName: "QA", phone: w.slice(0, 11), assessmentType: "fps" }
  });
  await db.productCategory.create({ data: { id: w, name: w, createdBy: boss } });
  await db.product.create({
    data: {
      id: w,
      name: w,
      categoryId: w,
      categoryName: w,
      imageUrl: "test",
      price: 100,
      createdBy: boss
    }
  });
  await db.workerAccount.update({
    where: { userId: w },
    data: { services: { create: { productId: w, gameName: "三角洲行动", gamePlatform: "pc" } } }
  });
  const { WorkerHub, HubAdmin } = require("../dist/modules/order/worker-hub");
  const { FollowUp } = require("../dist/modules/order/follow-up");
  const alerts = { workerTemplate: () => "fake", pushWorkers: async () => {} };
  const h = new WorkerHub(db, orders, alerts),
    desk = new HubAdmin(db, orders),
    scan = new FollowUp(db, orders, alerts);
  const me = { miniAuth: { sub: w } },
    cs = { adminAuth: { sub: "cs", role: "customer_service" } };
  const picture =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lFoAAAAASUVORK5CYII=";
  const review = (id, action = "approve", r = cs, image) =>
    desk.review(r, { id, action, result: "已核对", image });
  await h.push(me, { template: "fake", accept: true });
  const profile = (
    await h.submit(me, {
      kind: "profile",
      workerNickname: "测试" + w.slice(0, 6),
      serviceHours: "晚间"
    })
  ).data;
  await assert.rejects(h.submit(me, { kind: "profile", workerNickname: "测试二" }));
  await review(profile);
  assert.equal((await h.hub(me)).data.profile.serviceHours, "晚间");
  const oid = randomUUID(),
    where = { id: oid };
  await db.bizOrder.create({
    data: {
      id: oid,
      orderNo: oid,
      userId: boss,
      assignedWorkerId: w,
      productId: w,
      gameName: "三角洲行动",
      gamePlatform: "pc",
      status: "pendingTake",
      amount: 90,
      paidAmount: 90,
      discountFen: 1000,
      autoHours: 24,
      payMethod: "wx",
      coverImage: "",
      quantityText: "1",
      serviceTitle: "测试",
      packageTag: "test",
      createdBy: boss,
      deliveries: []
    }
  });
  const order = async () => (await orders.getWorkerOrder(w, oid)).data;
  assert.equal((await order()).earnings.gross, 10000);
  await assert.rejects(orders.startWorkerOrder(w, oid, "stale"));
  await orders.startWorkerOrder(w, oid, (await order()).revision);
  assert.ok(!(await order()).startedAt);
  await assert.rejects(orders.begin(w, oid, true));
  await h.begin(me, { id: oid });
  await assert.rejects(h.begin(me, { id: oid, confirm: true }));
  await desk.begin(cs, { id: oid });
  await assert.rejects(desk.begin(cs, { id: oid }));
  assert.ok((await order()).startedAt);
  assert.equal(
    (await orders.workerConfirmComplete(w, oid, { note: "已完成", images: [picture] })).code,
    0
  );
  for (const [min, step] of [
    [31, 1],
    [121, 2],
    [721, 3]
  ]) {
    await db.bizOrder.update({ where, data: { submittedAt: new Date(Date.now() - min * 60000) } });
    await scan.run();
    assert.equal((await order()).reminderStep, step);
  }
  assert.ok((await desk.list(cs)).data.queue.some((x) => x.id === oid));
  const incident = (await h.submit(me, { id: oid, kind: "incident", text: "复查", image: picture }))
    .data;
  assert.equal((await desk.proof(cs, incident)).data.length, 1);
  await db.bizOrder.update({ where, data: { submittedAt: new Date(Date.now() - 25 * 3600000) } });
  await scan.run();
  assert.equal((await order()).status, "pendingDone");
  await review(incident);
  await db.bizOrder.update({ where, data: { complaint: "待核查" } });
  await scan.run();
  assert.equal((await order()).status, "pendingDone");
  await db.bizOrder.update({ where, data: { complaint: null } });
  await scan.run();
  await scan.run();
  assert.equal((await order()).status, "done");
  assert.equal((await h.hub(me)).data.deposit, 8000);
  assert.equal((await h.focus(me)).data.amount, 0);
  const promo = (await h.submit(me, { kind: "promotion" })).data;
  await review(promo);
  assert.equal((await h.hub(me)).data.grade, "top");
  await desk.freeze(owner, { userId: w, reason: "核对", freeze: true });
  assert.equal((await h.focus(me)).data.blocked, true);
  await desk.freeze(owner, { userId: w, reason: "核对完成", freeze: false });
  const dup = randomUUID();
  await db.bizOrder.create({
    data: {
      id: dup,
      orderNo: dup,
      userId: boss,
      assignedWorkerId: null,
      productId: w,
      gameName: "三角洲行动",
      gamePlatform: "pc",
      status: "pendingTake",
      amount: 100,
      paidAmount: 100,
      payMethod: "wx",
      coverImage: "",
      quantityText: "1",
      serviceTitle: "测试",
      packageTag: "test",
      createdBy: boss,
      deliveries: []
    }
  });
  process.env.WECHAT_OPENAPI_PROXY = "true";
  process.env.WECHAT_WORKER_TEMPLATE_ID = "fake";
  const sent = [];
  t.mock.method(require("../dist/lib/https-json"), "httpsJson", async (url, options) => {
    sent.push(JSON.parse(options.body));
    return { errcode: 0 };
  });
  const sender = new (require("../dist/modules/order/order-alerts").OrderAlerts)(db, null);
  await sender.pushWorkers();
  assert.equal(sent.filter((v) => v.touser === w).length, 0);
  const before = await db.bizOrder.findUniqueOrThrow({ where: { id: dup } });
  assert.equal((await orders.assignOrderToWorker(dup, w, before.updatedAt.toISOString())).code, 0);
  await Promise.all([sender.pushWorkers(), sender.pushWorkers()]);
  assert.equal(sent.filter((v) => v.touser === w).length, 1);
  const payload = sent.find((v) => v.touser === w);
  assert.equal(payload.data.character_string5.value, dup);
  assert.equal(payload.data.thing1.value, "测试");
  assert.equal(payload.data.amount2.value, "100.00元");
  assert.match(payload.data.time4.value, /^20/);
  assert.ok(payload.data.thing6.value);
  assert.ok(payload.page.endsWith(dup));
  assert.equal((await orders.decline(w, dup, "区服不符")).code, 0);
  const excused = await db.workerCase.findFirstOrThrow({
    where: { orderId: dup, kind: "decline" }
  });
  assert.equal((await h.hub(me)).data.declined, 1);
  await review(excused.id);
  await assert.rejects(review(excused.id));
  assert.equal((await h.hub(me)).data.declined, 0);
  const exit = (await h.submit(me, { kind: "exit" })).data;
  await assert.rejects(review(exit));
  await review(exit, "approve", owner);
  await assert.rejects(review(exit, "paid", owner));
  await review(exit, "paid", owner, picture);
  await assert.rejects(review(exit, "paid", owner, picture));
  await assert.rejects(h.hub(me));
  await assert.rejects(desk.proof(cs, exit));
  assert.equal((await db.workerAccount.findUnique({ where: { userId: w } })).refundedDeposit, 8000);
});
