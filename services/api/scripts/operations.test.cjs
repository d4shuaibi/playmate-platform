const test = require("node:test"),
  assert = require("node:assert/strict");
const { PrismaClient } = require("@prisma/client");
const url = new URL(process.env.DATABASE_URL);
assert.equal(url.hostname, "127.0.0.1");
assert.equal(url.port, "64767");
assert.match(url.pathname, /^\/playmate_ops_test[0-9]*$/);
const db = new PrismaClient();
const { OpsController, InboxController } = require("../dist/modules/order/operations.controller");
const { OrderService } = require("../dist/modules/order/order.service");
const { ProductService } = require("../dist/modules/product/product.service");
const { AdminPermissionGuard } = require("../dist/modules/auth/admin-permission.guard");
const { Reflector } = require("@nestjs/core");
const { clock } = require("../dist/modules/order/ops");
const ops = new OpsController(db),
  inbox = new InboxController(db),
  catalog = new ProductService(db),
  orders = new OrderService(catalog, db, null);
const staff = { adminAuth: { sub: "adminQA" } },
  boss = { miniAuth: { sub: "boss" } },
  worker = { miniAuth: { sub: "worker" } },
  other = { miniAuth: { sub: "other" } };
const order = (id) => ({
  id,
  orderNo: id,
  userId: "boss",
  assignedWorkerId: "worker",
  status: "serving",
  amount: 100,
  paidAmount: 100,
  payMethod: "微信支付",
  coverImage: "",
  quantityText: "1",
  serviceTitle: "测试护航",
  packageTag: "QA",
  createdBy: "boss",
  deliveries: [],
  paidAt: new Date("2026-04-01T06:30:00Z"),
  wxTransactionId: "wx" + id
});
test.before(async () => {
  await db.user.createMany({
    data: ["boss", "worker", "other"].map((id) => ({ id, wechatOpenId: id }))
  });
  await db.workerAccount.create({
    data: {
      id: "w",
      userId: "worker",
      realName: "QA",
      assessmentType: "fps",
      phone: "12345678900",
      joinStatus: "approved",
      status: "active"
    }
  });
});
test.after(() => db.$disconnect());
test("客服可认证，不能读写资金或核实投诉", async () => {
  const guard = new AdminPermissionGuard(new Reflector());
  function check(name, permissions) {
    return guard.canActivate({
      getHandler: () => OpsController.prototype[name],
      getClass: () => OpsController,
      switchToHttp: () => ({ getRequest: () => ({ adminAuth: { permissions } }) })
    });
  }
  const permissions = ["worker.audit", "order.read", "order.dispatch"];
  for (const key of ["bill", "balance", "money", "verify"]) {
    assert.throws(() => check(key, permissions));
    assert.ok(check(key, ["order.write"]));
  }
  assert.ok(check("certify", permissions));
  await assert.rejects(ops.certify(staff, { id: "w", tags: ["测试"] }));
  await ops.certify(staff, { id: "w", tags: ["航天"], reason: "通过考核" });
  assert.deepEqual((await ops.quality({})).data[0].tags, ["航天"]);
});
test("计时商品改价后保留服务约定，不接受旧规则新下单", async () => {
  await db.productCategory.create({ data: { id: "c", name: "qa", createdBy: "boss" } });
  await db.product.create({
    data: {
      id: "p",
      name: "test",
      categoryId: "c",
      categoryName: "qa",
      imageUrl: "a",
      price: 100,
      createdBy: "boss",
      serviceSpecs: { 计时分钟: "60", 掉线处理: "申请暂停" }
    }
  });
  const input = {
    gameId: "abc",
    region: "test",
    accepted: true,
    productId: "p",
    price: 100,
    rules: (await catalog.getProduct("p")).data.rules
  };
  const created = (await orders.createMiniOrder("boss", input)).data;
  assert.equal(created.timer.duration, 60);
  await db.product.update({
    where: { id: "p" },
    data: { price: 120, serviceSpecs: { 计时分钟: "120" } }
  });
  assert.equal(
    (await orders.getMiniOrder("boss", created.id)).data.specSnapshot["掉线处理"],
    "申请暂停"
  );
  assert.notEqual((await orders.createMiniOrder("boss", input)).code, 0);
});
test("暂停双向授权、并发恢复、超时不结单、已读隔离与投诉核实", async () => {
  const id = "timer",
    where = { id };
  await db.bizOrder.create({
    data: {
      ...order(id),
      durationMin: 1,
      startedAt: new Date(Date.now() - 90000),
      complaint: "服务争议"
    }
  });
  const read = () => db.bizOrder.findUnique({ where });
  const act = async (r, action) =>
    inbox.timer(r, {
      id,
      action,
      revision: (await read()).updatedAt.toISOString(),
      reason: "断线"
    });
  await assert.rejects(act(other, "request"));
  await act(boss, "request");
  await assert.rejects(act(boss, "confirm"));
  await act(worker, "confirm");
  const paused = await read();
  assert.equal(clock(paused, Date.now() + 65000).elapsed, clock(paused).elapsed);
  assert.equal((await orders.workerConfirmComplete("worker", id, {})).code, 409);
  const resume = { id, action: "resume", revision: paused.updatedAt.toISOString() };
  assert.equal(
    (await Promise.allSettled([inbox.timer(boss, resume), inbox.timer(worker, resume)])).filter(
      (r) => r.status === "fulfilled"
    ).length,
    1
  );
  await act(worker, "request");
  await act(boss, "confirm");
  await act(worker, "resume");
  assert.equal((await read()).status, "serving");
  assert.equal(Number((await read()).paidAmount), 100);
  await ops.verify(staff, { id, valid: true, reason: "证据确认" });
  await assert.rejects(ops.verify(staff, { id, valid: false, reason: "重复" }));
  assert.equal((await ops.quality({})).data[0].issues, 1);
  const initial = (await inbox.inbox(boss, {})).data,
    ids = [initial.events[0].id];
  assert.equal((await inbox.read(other, { ids })).data.count, 0);
  assert.equal((await inbox.read(boss, { ids })).data.count, 1);
  assert.equal(
    (await new InboxController(db).inbox(boss, { count: "1" })).data.unread,
    initial.unread - 1
  );
  assert.equal((await inbox.inbox(worker, { side: "worker" })).data.unread, initial.unread);
  await assert.rejects(inbox.inbox(boss, { side: "worker" }));
});
test("支付退款双向核对、重复行和缺失行、余额及准备金去重", async () => {
  process.env.WECHAT_PAY_MCH_ID = "1234";
  await db.bizOrder.create({
    data: { ...order("refund"), refundStatus: "pending", refundNo: "m1" }
  });
  await ops.balance(staff, { fen: 1000 });
  await assert.rejects(ops.balance(staff, { fen: -1 }));
  const f = (await ops.money()).data;
  assert.equal(f.reserve, 20000);
  assert.equal(f.shortfall, 19000);
  await db.bizOrder.update({
    where: { id: "refund" },
    data: {
      status: "cancelled",
      refundStatus: "approved",
      refundedAt: new Date("2026-04-01T08:00:00Z"),
      refundProviderId: "r1"
    }
  });
  const lines = [
    "交易时间,商户号,商户订单号,微信订单号,交易状态,商户退款单号,微信退款单号,退款状态,订单金额,申请退款金额",
    "2026-04-01,1234,timer,wxtimer,SUCCESS,,,,100.00,0",
    "2026-04-01,1234,refund,wxrefund,SUCCESS,,,,100.00,0",
    "2026-04-01,1234,refund,wxrefund,REFUND,m1,r1,SUCCESS,0,100"
  ];
  const bill = async (a) => (await ops.bill(staff, { day: "2026-04-01", csv: a.join("\n") })).data;
  assert.equal((await bill(lines)).matched, 3);
  assert.equal((await bill([...lines, lines[1]])).issues.length, 1);
  assert.equal((await bill(lines.slice(0, 3))).issues.length, 1);
  assert.equal((await bill(lines.map((l) => l.replace("100.00", "1.00")))).issues.length, 2);
  await assert.rejects(bill(lines.map((l) => l.replace("1234", "9999"))));
});
test("500笔/天、30天数据，客服与打手分页及财务检查", async () => {
  const now = Date.now();
  for (let d = 0; d < 30; d++)
    await db.bizOrder.createMany({
      data: Array.from({ length: 500 }, (_, i) => {
        const createdAt = new Date(now - d * 86400000 - i * 60000),
          waiting = !d && i < 50;
        return {
          ...order("ops-" + d + "-" + i),
          assignedWorkerId: waiting ? null : "worker",
          status: waiting ? "pendingTake" : "done",
          createdAt,
          paidAt: createdAt,
          waitSince: createdAt,
          completedAt: waiting ? "" : createdAt.toISOString()
        };
      })
    });
  const start = performance.now();
  const [q, w, board, finance, quality] = await Promise.all([
    orders.listOrders({ queue: "waiting", pageSize: 10 }),
    orders.listWorkerOrders("worker", { bucket: "completed", pageSize: 20 }),
    orders.getWorkerWorkbench("worker", "online"),
    ops.money(),
    ops.quality({})
  ]);
  assert.equal(q.data.items[0].id, "ops-0-49");
  assert.equal(w.data.total, 14950);
  assert.equal(w.data.items.length, 20);
  assert.equal(board.data.summary.myProcessingCount, 1);
  assert.equal(quality.data[0].total, 14950);
  assert.ok(finance.data.broken.length > 0);
  console.log("15000 rows, 5 parallel reads ms", Math.round(performance.now() - start));
});
