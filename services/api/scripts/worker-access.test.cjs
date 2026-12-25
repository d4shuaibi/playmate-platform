const { test } = require("node:test");
const assert = require("node:assert/strict");
const { WorkerRoleGuard } = require("../dist/modules/auth/worker-role.guard");
const { WorkerService } = require("../dist/modules/worker/worker.service");
const context = (role) => ({
  switchToHttp: () => ({ getRequest: () => ({ miniAuth: { sub: "member", role } }) })
});
const denied = (e) => e.getStatus() === 403 && e.getResponse().code === 40301;

test("旧访问令牌在禁用后立即失效，重新启用后恢复，保持休整", async () => {
  const worker = {
    userId: "member",
    status: "active",
    joinStatus: "approved",
    presenceMode: "online"
  };
  const user = { role: "WORKER" };
  const db = {
    workerAccount: {
      findUnique: async ({ where }) => {
        assert.ok(where.id === "w" || where.userId === "member");
        return worker;
      },
      update: ({ data }) => Object.assign(worker, data)
    },
    user: { update: ({ data }) => Object.assign(user, data) },
    $executeRaw: async () => 0,
    $transaction: (ops) => Promise.all(ops)
  };
  const guard = new WorkerRoleGuard(db);
  const service = Object.create(WorkerService.prototype);
  service.prisma = db;
  const auth = context("worker");
  assert.equal(await guard.canActivate(auth), true);
  await service.toggleWorkerStatus({ id: "w", status: "disabled" });
  assert.equal(user.role, "USER");
  assert.equal(worker.presenceMode, "rest");
  await assert.rejects(guard.canActivate(auth), denied);
  await assert.rejects(guard.canActivate(context("user")), denied);
  await service.toggleWorkerStatus({ id: "w", status: "active" });
  assert.equal(user.role, "WORKER");
  assert.equal(await guard.canActivate(auth), true);
  assert.equal(worker.presenceMode, "rest");
});
test("未入驻、未审核和仅有普通角色均不能使用打手接口", async () => {
  for (const row of [null, { status: "active", joinStatus: "reviewing" }]) {
    const guard = new WorkerRoleGuard({ workerAccount: { findUnique: async () => row } });
    await assert.rejects(guard.canActivate(context("worker")), denied);
  }
  const guard = new WorkerRoleGuard({
    workerAccount: { findUnique: async () => ({ status: "active", joinStatus: "approved" }) }
  });
  await assert.rejects(guard.canActivate(context("user")), (e) => e.getStatus() === 403);
});
