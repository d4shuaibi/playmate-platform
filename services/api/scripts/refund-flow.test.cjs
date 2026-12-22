const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { PrismaClient } = require("@prisma/client");
const { OrderService } = require("../dist/modules/order/order.service");
const { RefundApiError } = require("../dist/modules/order/wechat-pay.service");
const { OverviewController } = require("../dist/modules/overview/overview.controller");

test("余额不足、限次重试、单号复用、并发、只查不退与财务预警", async (t) => {
  const url = new URL(process.env.DATABASE_URL);
  assert.equal(url.hostname, "127.0.0.1");
  assert.equal(url.pathname, "/playmate_finance_test");
  const db = new PrismaClient();
  t.after(() => db.$disconnect());
  const boss = randomUUID();
  await db.user.create({ data: { id: boss, wechatOpenId: boss } });
  const make = async () => {
    const id = randomUUID();
    await db.bizOrder.create({
      data: {
        id,
        orderNo: id,
        userId: boss,
        status: "pendingTake",
        refundStatus: "pending",
        amount: 100,
        paidAmount: 100,
        payMethod: "wx",
        wxTransactionId: id,
        coverImage: "",
        quantityText: "1",
        serviceTitle: "test",
        packageTag: "test",
        createdBy: boss,
        deliveries: []
      }
    });
    return id;
  };
  const id = await make(),
    calls = [];
  let existing = null,
    fail = true;
  const pay = {
    shouldSimulateImmediatePay: () => false,
    queryRefund: async () => existing,
    refund: async (p) => {
      calls.push(p);
      if (fail) throw new RefundApiError("申请", 403, '{"code":"NOT_ENOUGH"}');
      return { refundId: "wx", status: "PROCESSING" };
    }
  };
  const svc = new OrderService(null, db, pay);
  const act = (action) => svc.approveRefundAdmin(id, action);
  const due = () =>
    db.bizOrder.update({ where: { id }, data: { refundNextAt: new Date(Date.now() - 5000) } });
  const view = async () => (await svc.getOrder(id)).data;
  const first = await Promise.all([act(), act()]);
  assert.equal(first.filter((r) => r.code === 0).length, 1);
  assert.equal(calls.length, 1);
  assert.equal((await view()).refundPhase, "insufficient");
  assert.ok(Date.parse((await view()).refundNextAt) - Date.now() > 29 * 60000);
  const date = new Date(Date.now() + 28800000).toISOString().slice(0, 10);
  const metrics = (
    await new OverviewController(db).get({ adminAuth: { role: "owner" } }, date, date)
  ).data.totals;
  assert.ok(metrics.lowAmount >= 100 && metrics.reserve >= 100);
  await act("query");
  assert.equal(calls.length, 1);
  await assert.rejects(svc.rejectRefundAdmin(id), { status: 409 });
  for (let i = 0; i < 6; i++) {
    await due();
    await Promise.all([svc.pollRefunds(), new OrderService(null, db, pay).pollRefunds()]);
  }
  assert.equal(calls.length, 7);
  assert.equal((await view()).refundNextAt, null);
  await act("query");
  assert.equal((await view()).refundNextAt, null);
  fail = false;
  await act("retry");
  assert.equal(calls.length, 8);
  for (const c of calls) assert.deepEqual(c, calls[0]);
  assert.equal((await view()).refundPhase, "processing");
  assert.equal((await act("retry")).code, 409);
  await due();
  await svc.pollRefunds();
  assert.equal(calls.length, 8);
  existing = {
    out_trade_no: id,
    out_refund_no: calls[0].outRefundNo,
    transaction_id: id,
    amount: { refund: 1, total: 10000 },
    status: "SUCCESS",
    refund_id: "wx"
  };
  await act("query");
  assert.equal((await view()).refundStatus, "pending");
  existing.amount.refund = 10000;
  await act("query");
  assert.equal((await view()).refundStatus, "approved");
  assert.equal((await view()).refundNextAt, null);
  const old = await make();
  await db.bizOrder.update({ where: { id: old }, data: { refundNo: "old" } });
  pay.queryRefund = async () => {
    throw Error("timeout");
  };
  await svc.approveRefundAdmin(old, "query");
  assert.equal((await svc.getOrder(old)).data.refundNextAt, null);
  pay.queryRefund = async () => null;
  await svc.approveRefundAdmin(old, "query");
  assert.equal(calls.length, 8);
});
