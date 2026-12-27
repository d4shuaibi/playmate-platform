// Build the API first. Only runs against a disposable local MySQL test schema.
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { PrismaClient } = require("@prisma/client");
const { ProductService } = require("../dist/modules/product/product.service");
const { OrderService } = require("../dist/modules/order/order.service");
const url = new URL(process.env.DATABASE_URL);
assert.equal(url.hostname, "127.0.0.1");
assert.equal(url.pathname, "/playmate_test");

const test = require("node:test");
test("自选打手仅在付款后派单，未选或失效交客服", async (t) => {
  const db = new PrismaClient();
  t.after(() => db.$disconnect());
  const catalog = new ProductService(db),
    orders = new OrderService(catalog, db, null);
  const id = randomUUID(),
    buyer = id + "b",
    a = id + "a",
    b = id + "c";
  for (const userId of [buyer, a, b]) {
    await db.user.create({ data: { id: userId, nickname: userId } });
    await db.workerAccount.create({
      data: {
        id: userId,
        userId,
        assessmentType: "fps",
        realName: "private",
        phone: userId,
        presenceMode: "online"
      }
    });
  }
  const { WorkerService } = require("../dist/modules/worker/worker.service");
  const svc = new WorkerService(db);
  await svc.onModuleInit();
  const nick = "北辰" + id.slice(0, 6);
  const avatar = "https://example.test/api/files/avatars/avatar";
  const profile = (
    await svc.updateWorkerDetails(a, {
      workerNickname: nick,
      bio: "擅长航天",
      workerAvatar: avatar
    })
  ).data;
  assert.match(profile.workerCode, /^DS\d+$/);
  await svc.onModuleInit();
  await assert.rejects(svc.updateWorkerDetails(b, { workerNickname: nick }), /昵称/);
  await assert.rejects(svc.updateWorkerDetails(b, { workerNickname: "短" }), /昵称/);
  await db.productCategory.create({ data: { id, name: id, createdBy: buyer } });
  await db.product.create({
    data: {
      id,
      categoryId: id,
      categoryName: id,
      name: id,
      imageUrl: "test",
      price: 99,
      serviceSpecs: { 保底目标: "测试目标" },
      createdBy: buyer
    }
  });
  assert.equal((await orders.listAvailableWorkers(buyer, id)).data.items.length, 0);
  for (const worker of [a, b, buyer]) await svc.updateWorkerDetails(worker, { productIds: [id] });
  assert.equal(
    (await orders.gameAccount(buyer, id, { gameId: "角色", region: "微信" })).data.gameId,
    "角色"
  );
  assert.equal((await orders.gameAccount(a, id)).data, null);
  assert.equal((await orders.gameAccount(buyer, id)).data.region, "微信");
  const input = {
    productId: id,
    price: 99,
    rules: (await catalog.getProduct(id)).data.rules,
    accepted: true,
    gameId: "test",
    region: "微信",
    note: "地图"
  };
  assert.match(input.rules, /保底目标：测试目标/);
  await db.productCategory.update({ where: { id }, data: { gamePlatform: "mobile" } });
  assert.equal((await orders.listAvailableWorkers(buyer, id)).data.items.length, 0);
  assert.equal((await orders.gameAccount(buyer, id)).data, null);
  await db.productCategory.update({ where: { id }, data: { gamePlatform: "pc" } });
  assert.equal((await orders.gameAccount(buyer, id)).data.gameId, "角色");
  assert.equal((await orders.gameAccount(buyer, id, { remove: true })).data, null);
  const create = (preferredWorkerId, requestId) =>
    orders.createMiniOrder(buyer, {
      ...input,
      preferredWorkerId,
      requestId,
      allowReplacement: true
    });
  const state = (oid) => db.bizOrder.findUniqueOrThrow({ where: { id: oid } });
  const change = (data) => db.workerAccount.update({ where: { userId: a }, data });
  const list = async () => {
    let after = "",
      page,
      items = [];
    do {
      page = (await orders.listAvailableWorkers(buyer, id, after)).data;
      items.push(...page.items);
      after = items.at(-1)?.id;
    } while (page.hasMore);
    return items.filter((w) => w.id.startsWith(id));
  };
  assert.deepEqual(
    (await list()).map((w) => w.id),
    [a, b]
  );
  assert.deepEqual(Object.keys((await list())[0]).sort(), [
    "avatarUrl",
    "average",
    "bio",
    "busy",
    "completed",
    "grade",
    "id",
    "name",
    "rating",
    "reviews",
    "workerCode"
  ]);
  const first = (await list())[0];
  assert.equal(first.workerCode, profile.workerCode);
  assert.equal(first.avatarUrl, avatar);
  assert.equal(first.rating, null);
  assert.equal(first.busy, "");
  assert.equal(first.average, null);
  const { conversation, timing } = require("../dist/modules/order/service-center");
  assert.throws(() => timing({ remind: 4, staff: 2, replace: 5 }));
  assert.equal(
    (await orders.createMiniOrder(buyer, { ...input, appointment: "not-a-time" })).code,
    400
  );
  assert.equal(first.bio, "擅长航天");
  assert.match((await list())[1].name, /认证打手/);
  assert.equal((await create(buyer.toUpperCase())).code, 400);
  const manual = (await create()).data;
  await orders.recordPayment(manual.id, randomUUID());
  assert.equal((await state(manual.id)).assignedWorkerId, null);
  const protectedOrder = (await orders.createMiniOrder(buyer, { ...input, preferredWorkerId: a }))
    .data;
  await change({ presenceMode: "rest" });
  await orders.recordPayment(protectedOrder.id, randomUUID());
  const held = await state(protectedOrder.id);
  assert.equal(held.needsChoice, true);
  const revision = held.updatedAt.toISOString();
  assert.notEqual((await orders.assignOrderToWorker(held.id, b, revision)).code, 0);
  assert.equal(
    (await orders.changeDispatch(buyer, held.id, { mode: "choose", workerId: b, revision })).data
      .assignedWorkerId,
    b
  );
  assert.equal((await conversation(db, held.id, buyer, "准备上号"))[0].mine, true);
  assert.equal((await conversation(db, held.id, b))[0].mine, false);
  await assert.rejects(() => conversation(db, held.id, a));
  assert.equal((await list()).find((w) => w.id === b).busy, "待接单");
  await db.serviceNote.deleteMany({ where: { orderId: held.id } });
  await change({ presenceMode: "online" });
  await svc.updateWorkerDetails(b, { productIds: [] });
  assert.equal((await state(held.id)).needsChoice, true);
  assert.equal((await state(held.id)).assignedWorkerId, null);
  await svc.updateWorkerDetails(b, { productIds: [id] });
  const chooseManual = async () =>
    orders.changeDispatch(buyer, manual.id, {
      mode: "manual",
      revision: (await state(manual.id)).updatedAt.toISOString()
    });
  assert.equal((await chooseManual()).code, 409);
  await db.bizOrder.update({
    where: { id: manual.id },
    data: { waitSince: new Date(Date.now() - 181000) }
  });
  assert.ok(
    (await orders.listOrders({ queue: "waiting", keyword: manual.orderNo })).data.items.some(
      (o) => o.id === manual.id
    )
  );
  assert.equal((await chooseManual()).code, 409);
  await db.bizOrder.update({
    where: { id: manual.id },
    data: { waitSince: new Date(Date.now() - 301000) }
  });
  assert.equal((await chooseManual()).code, 0);
  const timed = (await create()).data;
  await orders.recordPayment(timed.id, randomUUID());
  await db.bizOrder.update({
    where: { id: timed.id },
    data: { waitSince: new Date(Date.now() - 601000) }
  });
  assert.ok((await orders.getMiniOrder(buyer, timed.id)).data.waitSeconds >= 600);
  assert.equal((await orders.requestRefundMini(buyer, timed.id)).code, 0);
  const declined = (await orders.createMiniOrder(buyer, { ...input, preferredWorkerId: a })).data;
  await orders.recordPayment(declined.id, randomUUID());
  assert.equal((await orders.decline(a, declined.id, "时间冲突")).code, 0);
  assert.equal((await state(declined.id)).needsChoice, true);
  const disabled = (await orders.createMiniOrder(buyer, { ...input, preferredWorkerId: a })).data;
  await orders.recordPayment(disabled.id, randomUUID());
  await svc.toggleWorkerStatus({ id: a, status: "disabled" });
  assert.equal((await state(disabled.id)).needsChoice, true);
  await svc.toggleWorkerStatus({ id: a, status: "active" });
  await change({ presenceMode: "online" });
  const chosen = (await create(a, id)).data;
  assert.equal(chosen.preferredWorkerName, nick);
  await svc.updateWorkerDetails(a, { workerNickname: nick + "新" });
  assert.equal(chosen.assignedWorkerId, "");
  assert.equal((await orders.getWorkerWorkbench(a, "online")).data.pendingOrders.length, 0);
  assert.equal((await create(a, id)).data.id, chosen.id);
  await assert.rejects(create(b, id));
  const tx = randomUUID();
  await orders.recordPayment(chosen.id, tx);
  assert.equal((await state(chosen.id)).assignedWorkerId, a);
  assert.equal((await state(chosen.id)).workerName, nick);
  assert.equal((await orders.getWorkerWorkbench(a, "online")).data.pendingOrders[0].id, chosen.id);
  assert.equal(
    (
      await orders.assignOrderToWorker(
        chosen.id,
        b,
        (await state(chosen.id)).updatedAt.toISOString()
      )
    ).code,
    0
  );
  await orders.recordPayment(chosen.id, tx);
  assert.equal((await state(chosen.id)).assignedWorkerId, b);
  for (const rating of [4, 5, null]) {
    const done = (await create()).data;
    await db.bizOrder.update({
      where: { id: done.id },
      data: { status: "done", assignedWorkerId: a, rating }
    });
  }
  const stats = (await list())[0];
  assert.equal(stats.completed, 3);
  assert.equal(stats.reviews, 2);
  assert.equal(stats.rating, 4.5);
  for (const data of [{ presenceMode: "rest" }, { status: "disabled" }]) {
    const pending = (await create(a)).data;
    await change(data);
    assert.deepEqual(
      (await list()).map((w) => w.id),
      [b]
    );
    assert.equal((await create(a)).code, 400);
    await orders.recordPayment(pending.id, randomUUID());
    const row = await state(pending.id);
    assert.equal(row.status, "pendingTake");
    assert.equal(row.assignedWorkerId, null);
    assert.match(row.dispatchLog, /转客服/);
    await change({ presenceMode: "online", status: "active" });
  }
});
