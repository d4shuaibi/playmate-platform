const { test } = require("node:test");
const assert = require("node:assert/strict");
const { WechatPayService, RefundApiError } = require("../dist/modules/order/wechat-pay.service");
test("仅明确的退款单不存在可返回空，微信错误保留阶段和错误码", async (t) => {
  const svc = new WechatPayService();
  svc.buildAuthorizationHeader = () => "mock";
  svc.isLiveConfigured = () => true;
  let status = 401,
    code = "SIGN_ERROR";
  t.mock.method(global, "fetch", async () =>
    Response.json(status === 200 ? null : { code, message: "private" }, { status })
  );
  await assert.rejects(svc.queryRefund("mock"), /查询 HTTP 401（SIGN_ERROR）/);
  status = 404;
  await assert.rejects(svc.queryRefund("mock"), RefundApiError);
  code = "RESOURCE_NOT_EXISTS";
  assert.equal(await svc.queryRefund("mock"), null);
  status = 200;
  await assert.rejects(svc.queryRefund("mock"), /响应无效/);
  status = 403;
  code = "NOT_ENOUGH";
  await assert.rejects(
    svc.refund({ outTradeNo: "mock", outRefundNo: "mock", refundFen: 1, totalFen: 1 }),
    { message: "微信退款申请 HTTP 403（NOT_ENOUGH）" }
  );
});
