const assert = require("node:assert/strict"),
  { test } = require("node:test"),
  { randomUUID } = require("node:crypto"),
  { PrismaClient } = require("@prisma/client"),
  { OrderService } = require("../dist/modules/order/order.service"),
  { WithdrawalsService } = require("../dist/modules/worker/withdrawals.service"),
  { FinanceController } = require("../dist/modules/worker/withdrawals.controller"),
  { nextMonday } = require("../dist/modules/worker/worker-ledger");
test("结单、单抵、并发提现、周一凭证及跨期退款", async (t) => {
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
  const make = async () => {
    const oid = randomUUID();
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
        amount: 100,
        paidAmount: 100,
        payMethod: "wx",
        coverImage: "",
        quantityText: "1",
        serviceTitle: "test",
        packageTag: "test",
        createdBy: boss,
        deliveries: []
      }
    });
    for (const result of [
      await orders.startWorkerOrder(w, oid),
      await orders.begin(w, oid, false),
      await orders.begin(boss, oid, true),
      await orders.workerConfirmComplete(w, oid, {
        note: "完成",
        images: [
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lFoAAAAASUVORK5CYII="
        ]
      })
    ])
      assert.equal(result.code, 0, result.message);
    return oid;
  };
  const close = async (oid) => {
    const r = await orders.confirmCloseOrderMini(boss, oid);
    assert.equal(r.code, 0, r.message);
  };
  const wallet = () => fin.wallet(w);
  await assert.rejects(fc.list({ adminAuth: { role: "customer_service" } }));
  await assert.rejects(fc.lines({ adminAuth: { role: "customer_service" } }, "missing"));
  await fin.register(w, 27000, w, boss);
  await assert.rejects(fin.register(w, 3001, boss, boss));
  const first = await make();
  await db.workerAccount.update({ where: { userId: w }, data: { grade: "top" } });
  const { WorkerRoleGuard } = require("../dist/modules/auth/worker-role.guard");
  const {
    WorkerWorkbenchMiniController
  } = require("../dist/modules/worker/worker-workbench.mini.controller");
  const revision = async () => {
    const req = { miniAuth: { sub: w, role: "worker" } };
    await new WorkerRoleGuard(db).canActivate({ switchToHttp: () => ({ getRequest: () => req }) });
    return new WorkerWorkbenchMiniController(orders, null).access(req).data.ledgerRevision;
  };
  const before = await revision();
  await close(first);
  assert.equal(await revision(), before + 1);
  assert.equal((await orders.getWorkerWorkbench(w, "rest")).data.summary.todayIncome, 80);

  const a = await wallet();
  assert.equal(a.deposit.held, 30000);
  assert.equal(a.amount, 5000);
  const second = await make();
  await close(second);
  await assert.rejects(fin.submit(w, a.version));
  const { WorkerIncomeService } = require("../dist/modules/worker/worker-income.service");
  assert.equal((await new WorkerIncomeService(orders).getSummary(w)).data.settledTotal, 165);
  assert.equal((await orders.getWorkerWorkbench(w, "rest")).data.summary.todayIncome, 165);
  const b = await wallet();
  assert.equal(b.amount, 13500);
  const attempts = await Promise.allSettled([fin.submit(w, b.version), fin.submit(w, b.version)]);
  assert.equal(attempts.filter((x) => x.status === "fulfilled").length, 1);
  await fin.process(attempts.find((x) => x.value).value.id, boss, "reject", "核对");
  const submit = async () => fin.submit(w, (await wallet()).version);
  let r = await submit();
  assert.equal(r.amount, 13500);
  await orders.requestRefundMini(boss, first);
  assert.equal((await wallet()).held, 1);
  assert.equal((await wallet()).blocked, false);
  assert.equal((await wallet()).amount, 8500);
  assert.equal((await wallet()).requests.find((x) => x.id === r.id).status, "void");
  const released = await submit();
  assert.equal(released.amount, 8500);
  await fin.process(released.id, boss, "reject", "恢复原测试");
  await assert.rejects(fin.process(r.id, boss, "approve"));
  await orders.rejectRefundAdmin(first);
  r = await submit();
  const approved = await fin.process(r.id, boss, "approve");
  assert.equal(nextMonday(new Date("2026-01-04T16:00:00Z")), "2026-01-12");
  const img = {
    buffer: await require("sharp")({
      create: { width: 8, height: 8, channels: 3, background: "white" }
    })
      .png()
      .toBuffer()
  };
  await assert.rejects(fc.pay(owner, r.id, img), /周一/);
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse(approved.scheduledDay + "T02:00:00Z") });
  await assert.rejects(fc.pay(owner, r.id, { buffer: Buffer.from("bad") }), /图片/);
  assert.equal((await fc.pay(owner, r.id, img)).data.status, "paid");
  await assert.rejects(fc.pay(owner, r.id, img));
  t.mock.timers.reset();
  await close(await make());
  const pending = await submit();
  const refund = async (oid) => {
    await orders.requestRefundMini(boss, oid);
    await db.bizOrder.update({ where: { id: oid }, data: { refundNo: oid } });
    await orders.finishRefund(oid, oid, randomUUID());
  };
  await refund(second);
  await assert.rejects(fin.process(pending.id, boss, "approve"));
  assert.equal((await wallet()).debt, 8500);
  await close(await make());
  const adjusted = await submit();
  assert.equal(adjusted.amount, 8500);
  assert.equal(adjusted.recovery, 8500);
  await refund(first);
  assert.equal((await wallet()).deposit.held, 27000);
  await Promise.all([close(await make()), close(await make())]);
  assert.equal((await wallet()).deposit.held, 30000);

  await db.workerAccount.update({ where: { userId: w }, data: { status: "disabled" } });
  const disabled = await wallet();
  assert.equal(disabled.disabled, true);
  await assert.rejects(fin.submit(w, disabled.version), /不可用/);
  const { FilesService } = require("../dist/modules/files/files.service");
  const { FilesController } = require("../dist/modules/files/files.controller");
  const files = new FilesController(new FilesService(db), null);
  const compact = await fc.list({ adminAuth: { role: "admin" } }, "1");
  const short = compact.data.requests.find((x) => x.id === r.id);
  assert.equal(short.lines.length, 0);
  assert.equal(
    short.lineCount,
    (await fc.lines({ adminAuth: { role: "admin" } }, r.id)).data.length
  );
  const doc = await db.privateDocument.create({
    data: { ownerId: w, mimeType: "image/png", content: img.buffer }
  });
  const app = await db.workerJoinApplication.create({
    data: {
      refNo: randomUUID(),
      userId: w,
      realName: "QA",
      age: 25,
      phone: w.slice(0, 11),
      idNo: "TEST",
      assessmentType: "fps",
      status: "reviewing",
      idCardFrontUrl: "private:" + doc.id
    }
  });
  const cs = { adminAuth: { role: "customer_service" } };
  const preview = () =>
    files.document(cs, doc.id, {
      setHeader() {},
      send(data) {
        assert.deepEqual(data, img.buffer);
      }
    });
  await preview();
  await db.workerJoinApplication.update({ where: { id: app.id }, data: { status: "approved" } });
  await assert.rejects(preview(), { status: 404 });
  await assert.rejects(fc.proof(cs, r.id, {}), { status: 403 });
  assert.ok(
    (await fc.list({ adminAuth: { role: "admin" } })).data.requests.some((item) => item.id === r.id)
  );
});
