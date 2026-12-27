const { test } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const appId = "wx1111111111111111",
  mchid = "sandbox",
  openId = "oa_local";
Object.assign(process.env, {
  NODE_ENV: "test",
  JWT_SECRET: crypto.randomUUID(),
  H5_PUBLIC_ORIGIN: "https://local.invalid",
  WECHAT_OA_APPID: appId,
  WECHAT_OA_SECRET: "test",
  WECHAT_PAY_APP_ID: "wx2222222222222222",
  WECHAT_PAY_MCH_ID: mchid,
  WECHAT_PAY_MERCHANT_CERT_SERIAL: "test",
  WECHAT_PAY_API_V3_KEY: "x".repeat(32),
  WECHAT_PAY_NOTIFY_URL: "https://local.invalid/api/wechat-pay/notify",
  WECHAT_PAY_PRIVATE_KEY: privateKey.export({ format: "pem", type: "pkcs8" }),
  WECHAT_PAY_PUBLIC_KEY_PEM: publicKey.export({ format: "pem", type: "spki" }),
  WECHAT_PAY_PUBLIC_KEY_ID: "test"
});
delete process.env.WECHAT_OA_PAY_ENABLED;
const http = require("../dist/lib/https-json");
const { OfficialController } = require("../dist/modules/auth/official.controller");
const { AuthTokenService } = require("../dist/modules/auth/auth-token.service");
const { AuthService } = require("../dist/modules/auth/auth.service");
const { OrderService } = require("../dist/modules/order/order.service");
const { WechatPayService } = require("../dist/modules/order/wechat-pay.service");
const { WechatPayNotifyController } = require("../dist/modules/order/wechat-pay-notify.controller");
const { OfficialAlerts, queueOfficial } = require("../dist/modules/order/official-alerts");
const pay = new WechatPayService();
const tokens = new AuthTokenService();
const account = { appId, openId, userId: "user", user: { role: "USER" } };
const row = {
  id: "o-local",
  userId: "user",
  amount: 100,
  paidAmount: 0,
  orderNo: "ORD-1",
  status: "pendingPay",
  payAppId: appId,
  createdAt: new Date(),
  updatedAt: new Date(),
  serviceTitle: "服务",
  user: { officialAccount: account, wechatOpenId: "old" }
};
let updates = 0,
  events = 0,
  state;
const db = {
  webLoginState: {
    create: async ({ data }) => (state = data),
    deleteMany: async ({ where }) => {
      if (
        state &&
        where.state === state.state &&
        where.proof === state.proof &&
        state.expiresAt > new Date()
      ) {
        state = null;
        return { count: 1 };
      }
      return { count: 0 };
    }
  },
  officialIdentity: {
    upsert: async ({ create }) => {
      assert.equal(create.openId, openId);
      return account;
    },
    findUnique: async () => account
  },
  refreshToken: {
    create: async () => {},
    findFirst: async () => ({ userId: "user", id: "t" }),
    updateMany: async () => ({ count: 1 })
  },
  user: { findUnique: async () => ({ ...row.user, id: "user", role: "USER" }) },
  bizOrder: {
    findUnique: async () => row,
    update: async ({ data }) => {
      updates++;
      Object.assign(row, data);
      return row;
    }
  },
  opsEvent: { createMany: async () => events++ },
  $queryRaw: async () => [],
  $transaction: async (cb) => cb(db)
};
const service = new OrderService(null, db, pay);
const controller = new OfficialController(db, tokens, pay);
const trade = {
  trade_type: "JSAPI",
  trade_state: "SUCCESS",
  appid: appId,
  mchid,
  out_trade_no: row.id,
  transaction_id: "tx1",
  amount: { total: 10000, currency: "CNY" },
  payer: { openid: openId }
};
function signature(body) {
  const ts = String(Math.floor(Date.now() / 1000)),
    nonce = "abc";
  return {
    "wechatpay-signature": crypto
      .sign("sha256", Buffer.from(ts + "\n" + nonce + "\n" + body + "\n"), privateKey)
      .toString("base64"),
    "wechatpay-timestamp": ts,
    "wechatpay-nonce": nonce,
    "wechatpay-serial": "test"
  };
}
async function callback(event_type, info, invalid = false) {
  const nonce = "123456789123",
    associated_data = "transaction";
  const cipher = crypto.createCipheriv(
    "aes-256-gcm",
    Buffer.from(process.env.WECHAT_PAY_API_V3_KEY),
    nonce
  );
  cipher.setAAD(Buffer.from(associated_data));
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify(info)),
    cipher.final(),
    cipher.getAuthTag()
  ]).toString("base64");
  const body = JSON.stringify({
    event_type,
    resource: { algorithm: "AEAD_AES_256_GCM", nonce, associated_data, ciphertext }
  });
  const res = await new WechatPayNotifyController(service, pay).handle(
    { rawBody: Buffer.from(body), headers: signature(invalid ? "invalid" : body) },
    { status() {} }
  );
  return res.code;
}
test("OAuth 浏览器绑定、一次消费、刷新保持渠道", async () => {
  let calls = 0;
  http.httpsJson = async (url) => {
    calls++;
    assert.equal(new URL(url).searchParams.get("appid"), appId);
    return { openid: openId };
  };
  const auth = (await controller.start()).data;
  assert.equal(new URL(auth.url).searchParams.get("redirect_uri"), "https://local.invalid/");
  assert.notEqual(
    (await controller.login({ ...auth, code: "test", verifier: "0".repeat(64) })).code,
    0
  );
  const login = await controller.login({ ...auth, code: "test" });
  assert.equal(tokens.verifyAccessToken(login.data.accessToken).channel, "official");
  assert.notEqual((await controller.login({ ...auth, code: "test" })).code, 0);
  assert.equal(calls, 1);
  const fresh = await new AuthService(db, tokens, null).miniRefresh({
    refreshToken: login.data.refreshToken
  });
  assert.equal(tokens.verifyAccessToken(fresh.data.accessToken).channel, "official");
  assert.notEqual(fresh.data.refreshToken, login.data.refreshToken);
});
test("服务号默认禁止创建订单和预付，隔离渠道和用户", async () => {
  assert.equal((await service.createMiniOrder("user", {}, true)).code, 403);
  assert.equal((await service.requestMiniOrderWechatPrepay("user", row.id, true)).code, 403);
  assert.equal((await service.requestMiniOrderWechatPrepay("user", row.id, false)).code, 409);
  assert.equal((await service.requestMiniOrderWechatPrepay("other", row.id, true)).code, 403);
});
test("JSAPI 使用服务号 AppID、对应 OpenID 和分，签名可验证", async () => {
  process.env.WECHAT_OA_PAY_ENABLED = "true";
  global.fetch = async (url, opts) => {
    assert.ok(url.endsWith("/v3/pay/transactions/jsapi"));
    const q = JSON.parse(opts.body);
    assert.deepEqual([q.appid, q.payer.openid, q.amount.total], [appId, openId, 10000]);
    const body = JSON.stringify({ prepay_id: "local" });
    return new Response(body, { headers: signature(body) });
  };
  const result = await service.requestMiniOrderWechatPrepay("user", row.id, true);
  assert.equal(result.code, 0);
  const p = result.data.payment;
  assert.equal(p.appId, appId);
  assert.ok(
    crypto.verify(
      "sha256",
      Buffer.from([p.appId, p.timeStamp, p.nonceStr, p.package, ""].join("\n")),
      publicKey,
      Buffer.from(p.paySign, "base64")
    )
  );
  delete process.env.WECHAT_OA_PAY_ENABLED;
});
test("支付验签、解密、错配拦截、关闭新收款也处理在途回调，重复通知只入账一次", async () => {
  assert.equal(await callback("TRANSACTION.SUCCESS", trade, true), "FAIL");
  for (const bad of [
    { appid: "wx2222222222222222" },
    { payer: { openid: "old" } },
    { amount: { total: 1, currency: "CNY" } },
    { mchid: "wrong" }
  ])
    assert.equal(await service.applyPaymentResult({ ...trade, ...bad }), false);
  assert.equal(updates, 0);
  for (let i = 0; i < 2; i++) assert.equal(await callback("TRANSACTION.SUCCESS", trade), "SUCCESS");
  assert.deepEqual([updates, events, row.status, row.paidAmount], [1, 1, "pendingTake", 100]);
  assert.equal(await service.applyPaymentResult({ ...trade, transaction_id: "tx2" }), false);
});
test("退款通知校验原交易、单号和金额，匹配后交给现有结算事务", async () => {
  row.refundNo = "rf";
  row.refundStatus = "pending";
  db.bizOrder.updateMany = async ({ data }) => {
    Object.assign(row, data);
    return { count: 1 };
  };
  db.clubCoupon = { updateMany: async () => ({ count: 0 }) };
  const refund = {
    refund_status: "SUCCESS",
    mchid,
    out_trade_no: row.id,
    out_refund_no: "rf",
    refund_id: "remote",
    transaction_id: "tx1",
    amount: { total: 10000, refund: 10000 }
  };
  for (const bad of [
    { transaction_id: "other" },
    { out_refund_no: "other" },
    { amount: { total: 10000, refund: 1 } }
  ])
    assert.equal(await callback("REFUND.SUCCESS", { ...refund, ...bad }), "FAIL");
  assert.equal(row.refundStatus, "pending");
  assert.equal(await callback("REFUND.SUCCESS", refund), "SUCCESS");
  assert.equal(row.refundStatus, "approved");
  assert.equal(row.refundProviderId, "remote");
  assert.equal(await callback("REFUND.SUCCESS", refund), "SUCCESS");
  assert.equal(events, 2);
});
test("模板未配置不发送，已配置走服务号凭证，打手转派跳过", async () => {
  assert.deepEqual(queueOfficial("user", "order"), {});
  for (const kind of ["ORDER", "WORKER"]) {
    process.env["WECHAT_OA_" + kind + "_TEMPLATE_ID"] = "template";
    process.env["WECHAT_OA_" + kind + "_TEMPLATE_FIELDS"] = JSON.stringify({
      character_string1: "orderNo",
      amount2: "amount"
    });
  }
  let sent;
  http.httpsJson = async (url, o) => {
    if (url.endsWith("stable_token")) return { access_token: "local" };
    sent = JSON.parse(o.body);
    return { errcode: 0 };
  };
  const alerts = new OfficialAlerts(db);
  const event = {
    ...queueOfficial("user", "order"),
    userId: "user",
    side: "user",
    target: row.id,
    id: "notice",
    title: "已支付",
    createdAt: new Date()
  };
  assert.equal(event.pushState, "queued");
  assert.equal(await alerts.deliver(event), "sent");
  assert.equal(sent.touser, openId);
  assert.equal(sent.data.amount2.value, "100.00元");
  assert.ok(sent.url.endsWith("order-detail/index?id=o-local"));
  assert.equal(await alerts.deliver({ ...event, side: "worker" }), "skipped");
});

test("退款查单拒绝无签名成功响应，接收已签名的查询结果", async () => {
  const body = JSON.stringify({ status: "SUCCESS", refund_id: "rf" });
  global.fetch = async () => new Response(body);
  await assert.rejects(pay.queryRefund("rf"), /验签失败/);
  global.fetch = async () => new Response(body, { headers: signature(body) });
  assert.equal((await pay.queryRefund("rf")).refund_id, "rf");
});
test("微信主动查单验签后识别原付款", async () => {
  global.fetch = async () => {
    const body = JSON.stringify(trade);
    return new Response(body, { headers: signature(body) });
  };
  const result = await pay.queryOrderByOutTradeNo(row.id);
  assert.equal(await service.applyPaymentResult(result, row.id), true);
  assert.equal(await service.applyPaymentResult(result, "other"), false);
});
