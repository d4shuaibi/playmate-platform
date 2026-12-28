const assert = require("node:assert/strict"),
  { test } = require("node:test"),
  { randomUUID: uuid } = require("node:crypto");
const { PrismaClient } = require("@prisma/client"),
  { OrderService } = require("../dist/modules/order/order.service"),
  { ProductService } = require("../dist/modules/product/product.service"),
  { SalesController, OfferController } = require("../dist/modules/order/sales.controller");
test("群开单、折扣审批、并发认领、查单核销、支付回调与成本冲销", async (t) => {
  const url = new URL(process.env.DATABASE_URL);
  assert.equal(url.hostname, "127.0.0.1");
  assert.match(url.pathname, /^\/playmate_sales_test[0-9]*$/);
  Object.assign(process.env, {
    H5_PUBLIC_ORIGIN: "https://qa.invalid",
    WECHAT_OA_PAY_ENABLED: "true",
    WECHAT_OA_SECRET: "isolated",
    WECHAT_COMPANY_QR_ENABLED: "true",
    WECHAT_PAY_MCH_ID: "qa",
    WECHAT_OA_APPID: "wx-test"
  });
  const db = new PrismaClient(),
    p = new ProductService(db);
  t.after(() => db.$disconnect());
  let receipt;
  const orders = new OrderService(p, db, {
    matchesMerchant: () => true,
    officialReady: () => true,
    shouldSimulateImmediatePay: () => false,
    queryOrderByOutTradeNo: async () => {
      if (!receipt) throw Error();
      return receipt;
    }
  });
  const sales = new SalesController(db, orders, p),
    offers = new OfferController(db, orders);
  const productId = uuid(),
    staff = { adminAuth: { sub: uuid(), accountId: uuid(), role: "customer_service" } },
    admin = { adminAuth: { sub: "manager", role: "admin", accountId: uuid() } };
  const buyers = [uuid(), uuid()].map((sub) => ({ miniAuth: { sub, channel: "official" } }));
  for (const {
    miniAuth: { sub: id }
  } of buyers)
    await db.user.create({
      data: {
        id,
        wechatOpenId: id,
        officialAccount: { create: { key: id, appId: "wx-test", openId: id } }
      }
    });
  await db.productCategory.create({
    data: { id: productId, name: productId, createdBy: productId }
  });
  await db.product.create({
    data: {
      id: productId,
      name: productId,
      categoryId: productId,
      categoryName: productId,
      imageUrl: "test",
      price: 100,
      createdBy: productId
    }
  });
  await assert.rejects(sales.setCode(staff, {}));
  await sales.setCode(admin, { image: "data:image/png;base64,iVBORw0KGgoAAA==" });
  const open = async (channel, discountFen) => {
    const req = {
      productId,
      priceFen: 10000,
      channel,
      discountFen,
      source: "QA",
      requestKey: uuid()
    };
    const {
      data: { id }
    } = await sales.open(staff, req);
    assert.equal((await sales.open(staff, req)).data.id, id);
    const { token } = await db.deskQuote.findUnique({ where: { id } });
    if (discountFen) {
      await assert.rejects(offers.read(buyers[0], { token }));
      await assert.rejects(sales.review(staff, { action: "approve", id }));
      await sales.review(admin, { action: "approve", id });
    }
    const {
      data: { hours }
    } = await offers.read(buyers[0], { token });
    return {
      token,
      hours,
      total: 10000 - discountFen,
      accepted: true,
      gameId: "player",
      region: "微信区"
    };
  };
  const form = await open("code", 1000);
  await assert.rejects(offers.claim(buyers[0], { ...form, total: 1 }));
  const race = await Promise.allSettled(buyers.map((b) => offers.claim(b, form)));
  const i = race.findIndex((x) => x.value?.data?.id);
  assert.ok(i >= 0, JSON.stringify(race.map((x) => x.reason?.stack || x.value)));
  assert.equal(race[1 - i].status, "rejected");
  const buyer = buyers[i],
    id = race[i].value.data.id;
  await assert.rejects(offers.read(buyers[1 - i], form));
  assert.equal((await offers.claim(buyer, form)).data.id, id);
  assert.equal((await orders.requestMiniOrderWechatPrepay(buyer.miniAuth.sub, id, true)).code, 409);
  const tx = Date.now() + "12345678",
    trade = uuid().replaceAll("-", ""),
    verify = () => sales.verify(admin, { id, trade, tx });
  await offers.submit(buyer, { orderId: id, tx });
  assert.throws(() => sales.verify(staff, { id, trade, tx }));
  await assert.rejects(verify());
  const valid = {
    trade_state: "SUCCESS",
    mchid: "qa",
    out_trade_no: trade,
    transaction_id: tx,
    amount: { currency: "CNY", total: 9000 },
    success_time: new Date().toISOString()
  };
  for (const patch of [
    { amount: { currency: "CNY", total: 1 } },
    { trade_state: "REFUND" },
    { mchid: "bad" },
    { transaction_id: "wrong" },
    { success_time: "2020-01-01" }
  ]) {
    receipt = { ...valid, ...patch };
    await assert.rejects(verify());
  }
  const get = () => db.bizOrder.findUnique({ where: { id } });
  assert.equal((await get()).status, "pendingPay");
  receipt = valid;
  await verify();
  await assert.rejects(verify());
  const paid = await get();
  assert.equal(+paid.paidAmount, 90);
  assert.equal(paid.merchantTradeNo, trade);
  const again = (await offers.claim(buyer, await open("code", 1000))).data.id;
  await offers.submit(buyer, { orderId: again, tx });
  receipt = { ...valid, success_time: new Date().toISOString() };
  await assert.rejects(sales.verify(admin, { id: again, trade, tx }));
  const a = (await offers.claim(buyer, await open("jsapi", 0))).data.id;
  const event = {
    ...valid,
    trade_type: "JSAPI",
    out_trade_no: a,
    transaction_id: tx + "1",
    payer: { openid: buyer.miniAuth.sub },
    amount: { currency: "CNY", total: 10000 }
  };
  assert.equal(await orders.applyPaymentResult(event), true);
  assert.equal(await orders.applyPaymentResult(event), true);
  const day = new Date(Date.now() + 28800000).toISOString().slice(0, 10);
  const expense = {
    kind: "客服成本",
    memo: uuid(),
    day,
    requestKey: uuid(),
    fen: 500,
    orderNo: paid.orderNo
  };
  await assert.rejects(sales.cost(staff, expense));
  await sales.cost(admin, expense);
  await sales.cost(admin, expense);
  const report = async () => (await sales.report(admin, day, day)).data;
  const summary = await report();
  assert.equal(summary.employees.find((x) => x.actor === staff.adminAuth.sub).income, 19000);
  assert.equal(summary.orders.find((x) => x.id === id).profit, -500);
  const reverse = summary.costs.find((x) => x.memo === expense.memo).id;
  await sales.cost(admin, { ...expense, reverse, requestKey: uuid() });
  await assert.rejects(sales.cost(admin, { ...expense, reverse, requestKey: uuid() }));
  assert.equal((await report()).orders.find((x) => x.id === id).profit, 0);

  // 100 元原价优惠 10 元，普通打手仍得 80 元。全部单抵也属于打手所得。
  const worker = buyers[1 - i].miniAuth.sub;
  await db.workerAccount.create({
    data: { userId: worker, realName: "QA", phone: worker.slice(0, 11), assessmentType: "fps" }
  });
  const completed = await db.bizOrder.update({
    where: { id },
    data: { assignedWorkerId: worker, status: "done" }
  });
  const { creditOrder } = require("../dist/modules/worker/worker-ledger");
  await db.$transaction((tr) => creditOrder(tr, completed));
  const settled = (await report()).orders.find((x) => x.id === id);
  assert.equal(settled.worker, 8000);
  assert.equal(settled.profit, 1000);
  const refundNo = uuid();
  await db.bizOrder.update({ where: { id }, data: { refundStatus: "pending", refundNo } });
  const refund = {
    refund_status: "SUCCESS",
    mchid: "qa",
    out_trade_no: trade,
    out_refund_no: refundNo,
    refund_id: uuid(),
    transaction_id: tx,
    amount: { total: 9000, refund: 9000 }
  };
  assert.equal(await orders.applyRefundNotice({ ...refund, out_trade_no: id }), false);
  assert.equal(await orders.applyRefundNotice(refund), true);
  assert.equal(await orders.applyRefundNotice(refund), true);
  const reversed = (await report()).orders.find((x) => x.id === id);
  assert.equal(reversed.refund, 9000);
  assert.equal(reversed.worker, 0);
  assert.equal(reversed.profit, 0);
  const expired = await open("jsapi", 0);
  await db.deskQuote.update({ where: { token: expired.token }, data: { expiresAt: new Date(0) } });
  await assert.rejects(offers.claim(buyer, expired));
  assert.throws(() => sales.report(staff, day, day));
  const outdated = await open("jsapi", 0);
  await db.product.update({ where: { id: productId }, data: { price: 105 } });
  const stale = await offers.claim(buyer, outdated).catch(() => null);
  assert.ok(!stale?.data?.id);
  assert.equal((await db.deskQuote.findUnique({ where: { token: outdated.token } })).orderId, null);
});
