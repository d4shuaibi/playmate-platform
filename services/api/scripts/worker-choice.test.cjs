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
  await db.productCategory.create({ data: { id, name: id, createdBy: buyer } });
  await db.product.create({
    data: {
      id,
      categoryId: id,
      categoryName: id,
      name: id,
      imageUrl: "test",
      price: 99,
      createdBy: buyer
    }
  });
  const input = {
    productId: id,
    price: 99,
    rules: (await catalog.getProduct(id)).data.rules,
    accepted: true,
    gameId: "test",
    region: "微信",
    note: "地图"
  };
  const create = (preferredWorkerId, requestId) =>
    orders.createMiniOrder(buyer, { ...input, preferredWorkerId, requestId });
  const state = (oid) => db.bizOrder.findUniqueOrThrow({ where: { id: oid } });
  const change = (data) => db.workerAccount.update({ where: { userId: a }, data });
  const list = async () => {
    let after = "",
      page,
      items = [];
    do {
      page = (await orders.listAvailableWorkers(buyer, after)).data;
      items.push(...page.items);
      after = items.at(-1)?.id;
    } while (page.hasMore);
    return items.filter((w) => w.id.startsWith(id));
  };
  assert.deepEqual(
    (await list()).map((w) => w.id),
    [a, b]
  );
  assert.deepEqual(Object.keys((await list())[0]).sort(), ["avatarUrl", "grade", "id", "name"]);
  assert.equal((await create(buyer.toUpperCase())).code, 400);
  const manual = (await create()).data;
  await orders.recordPayment(manual.id, randomUUID());
  assert.equal((await state(manual.id)).assignedWorkerId, null);
  const chosen = (await create(a, id)).data;
  assert.equal(chosen.preferredWorkerName, a);
  assert.equal(chosen.assignedWorkerId, "");
  assert.equal((await orders.getWorkerWorkbench(a, "online")).data.pendingOrders.length, 0);
  assert.equal((await create(a, id)).data.id, chosen.id);
  await assert.rejects(create(b, id));
  const tx = randomUUID();
  await orders.recordPayment(chosen.id, tx);
  assert.equal((await state(chosen.id)).assignedWorkerId, a);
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
