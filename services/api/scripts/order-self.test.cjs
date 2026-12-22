const { test } = require("node:test");
const assert = require("node:assert/strict");
const { OrderService } = require("../dist/modules/order/order.service");
function setup(status, assignedWorkerId) {
  const row = {
    id: "order",
    userId: "buyer",
    assignedWorkerId,
    status,
    createdAt: new Date(),
    updatedAt: new Date(),
    amount: 10,
    paidAmount: 10,
    deliveries: [],
    refundStatus: "none"
  };
  const db = {
    bizOrder: { findUnique: async () => row },
    workerAccount: { findUnique: async ({ where }) => ({ userId: where.userId.toLowerCase() }) },
    user: { findUnique: async () => ({ nickname: "打手乙" }) }
  };
  const service = new OrderService(null, db, null);
  service.transition = async (current, data) => ({ ...current, ...data });
  return { service, revision: row.updatedAt.toISOString() };
}
for (const status of ["pendingTake", "serving"])
  test(status + " 禁止自派，允许派给其他人", async () => {
    const { service, revision } = setup(status, status === "serving" ? "old" : null);
    for (const id of ["buyer", "BUYER"])
      assert.equal((await service.assignOrderToWorker("order", id, revision)).code, 403);
    assert.equal(
      (await service.assignOrderToWorker("order", "other", revision)).data.assignedWorkerId,
      "other"
    );
  });
for (const [status, method] of [
  ["pendingTake", "startWorkerOrder"],
  ["serving", "workerConfirmComplete"],
  ["pendingDone", "confirmCloseOrderMini"]
])
  test(method + " 拦截历史自派订单", async () => {
    const { service } = setup(status, "buyer");
    assert.equal((await service[method]("buyer", "order")).code, 403);
    const other = setup(status, "other").service;
    assert.equal(
      (await other[method](status === "pendingDone" ? "buyer" : "other", "order")).code,
      0
    );
  });
