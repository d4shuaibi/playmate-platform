const assert = require("node:assert/strict"),
  { test } = require("node:test"),
  { randomUUID } = require("node:crypto"),
  { PrismaClient } = require("@prisma/client"),
  { OrderService } = require("../dist/modules/order/order.service"),
  { WithdrawalsService } = require("../dist/modules/worker/withdrawals.service"),
  { FinanceController } = require("../dist/modules/worker/withdrawals.controller"),
  { nextMonday } = require("../dist/modules/worker/worker-ledger");
test("排班、冲突、催促与免责、免费变更和退款核实", async (t) => {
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
  const h = new WorkerHub(db, orders, { workerTemplate: () => "" }),
    desk = new HubAdmin(db, orders),
    me = { miniAuth: { sub: w } },
    buyer = { miniAuth: { sub: boss } },
    cs = { adminAuth: { sub: "cs", role: "customer_service" } };
  const { checkWait } = require("../dist/modules/order/shifts");
  const make = async () => {
    const id = randomUUID();
    await db.bizOrder.create({
      data: {
        id,
        orderNo: id,
        userId: boss,
        assignedWorkerId: w,
        productId: w,
        gameName: "三角洲行动",
        gamePlatform: "pc",
        status: "pendingTake",
        durationMin: 120,
        amount: 100,
        paidAmount: 100,
        payMethod: "wx",
        coverImage: "",
        quantityText: "1",
        serviceTitle: "测试",
        packageTag: "test",
        createdBy: boss,
        deliveries: [],
        waitSince: new Date(Date.now() - 360000)
      }
    });
    return id;
  };
  const prefs = { days: [], start: 0, end: 24, products: [w] };
  await h.shift(me, prefs);
  await db.workerAccount.update({ where: { userId: w }, data: { presenceMode: "online" } });
  assert.ok((await orders.listAvailableWorkers(boss, w)).data.items.length);
  await h.shift(me, { ...prefs, products: ["none"] });
  assert.equal((await orders.listAvailableWorkers(boss, w)).data.items.length, 0);
  await h.shift(me, prefs);
  const id = await make(),
    other = await make();
  const read = () => db.bizOrder.findUniqueOrThrow({ where: { id } });
  const act = async (r, act, patch = {}) =>
    h.change(r, { id, revision: (await read()).updatedAt.toISOString(), act, ...patch });
  assert.equal((await h.focus(me)).data.work.filter((x) => x.conflict).length, 2);
  await checkWait(db);
  assert.ok((await read()).missedAt);
  await orders.startWorkerOrder(w, id);
  await orders.begin(w, id, false);
  await assert.rejects(act(me, "exit"));
  await db.bizOrder.update({
    where: { id },
    data: { startRequestedAt: new Date(Date.now() - 360000) }
  });
  await checkWait(db);
  assert.equal((await read()).startAlert, 1);
  await act(me, "nudge");
  await assert.rejects(act(me, "nudge"));
  await db.bizOrder.update({
    where: { id },
    data: { startRequestedAt: new Date(Date.now() - 960000) }
  });
  await checkWait(db);
  assert.equal((await read()).startAlert, 2);
  await act(me, "exit");
  assert.equal((await read()).assignedWorkerId, null);
  assert.equal((await db.workerAccount.findUnique({ where: { userId: w } })).declinedJobs, 0);
  await orders.assignOrderToWorker(id, w, (await read()).updatedAt.toISOString());
  await orders.startWorkerOrder(w, id);
  await orders.begin(w, id, false);
  await orders.begin(boss, id, true);
  await act(me, "propose", { text: "赠送陪练", extra: 15 });
  assert.equal((await read()).durationMin, 120);
  await assert.rejects(act(me, "agree"));
  await act(buyer, "reject");
  assert.equal((await read()).durationMin, 120);
  await db.bizOrder.update({ where: { id }, data: { startedAt: new Date(Date.now() - 5400000) } });
  await orders.requestRefundMini(boss, id, "临时需求");
  assert.equal((await orders.approveRefundAdmin(id)).code, 409);
  await assert.rejects(orders.rejectRefundAdmin(id, true));
  assert.equal((await read()).pauseBy, "refund");
  await desk.assess(cs, {
    id,
    revision: (await read()).updatedAt.toISOString(),
    responsibility: "老板",
    reason: "新增要求不在约定范围，继续原约定",
    suggest: "驳回并协商继续履约"
  });
  assert.equal((await read()).assessment.minutes, 90);
  assert.equal((await orders.rejectRefundAdmin(id, true)).code, 0);
  assert.equal((await read()).status, "serving");
  assert.equal(await db.workerCredit.count({ where: { orderId: id } }), 0);
  assert.equal((await read()).refundNo, null);
  assert.equal((await read()).pausedAt, null);
  await act(me, "propose", { text: "陪练延长", extra: 10 });
  await act(buyer, "agree");
  await assert.rejects(act(buyer, "agree"));
  assert.equal((await read()).durationMin, 130);
  assert.equal(Number((await read()).amount), 100);
  const incident = (await h.submit(me, { kind: "incident", id, text: "申请核实" })).data;
  await desk.take(cs, { id: incident });
  await assert.rejects(desk.take(cs, { id: incident }));
  await h.more(me, {
    id: incident,
    image:
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lFoAAAAASUVORK5CYII="
  });
  await desk.review(cs, { id: incident, action: "reject", result: "凭证不全" });
  const rc = (await h.submit(me, { kind: "recheck", id: incident, text: "复核" })).data;
  assert.equal((await desk.proof(cs, rc)).data.length, 1);
  await h.submit(me, { kind: "feedback", score: 5, text: "测试建议" });
  assert.ok(other);
});
