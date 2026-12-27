const { test } = require("node:test");
const assert = require("node:assert/strict");
const { OrderService } = require("../dist/modules/order/order.service");
function setup(status, assignedWorkerId) {
  const row = {
    id: "order",
    userId: "buyer",
    assignedWorkerId,
    status,
    startedAt: status === "serving" ? new Date() : null,
    createdAt: new Date(),
    updatedAt: new Date(),
    amount: 10,
    paidAmount: 10,
    deliveries: [],
    refundStatus: "none"
  };
  const db = {
    bizOrder: { findUnique: async () => row },
    workerAccount: {
      findUnique: async ({ where }) => ({
        id: "worker-account",
        publicProfile: { serial: 1, workerNickname: "北辰" },
        userId: where.userId.toLowerCase()
      })
    },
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
    const result = await service.assignOrderToWorker("order", "other", revision);
    assert.equal(result.data.assignedWorkerId, "other");
    assert.equal(result.data.workerName, "北辰");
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
      (
        await other[method](
          status === "pendingDone" ? "buyer" : "other",
          "order",
          status === "pendingDone"
            ? false
            : status === "pendingTake"
              ? undefined
              : {
                  note: "完成",
                  images: [
                    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lFoAAAAASUVORK5CYII="
                  ]
                }
        )
      ).code,
      0
    );
  });
