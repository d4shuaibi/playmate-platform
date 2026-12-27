const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { AdminAuthService } = require("../dist/modules/auth/admin-auth.service");
const hash = (value) => createHash("sha256").update(value).digest("hex");
const username = "fixture";
process.env.ADMIN_AUTH_ACCOUNTS_JSON = JSON.stringify([
  { username, id: "env", role: "owner", passwordHash: hash("env-fixture") }
]);
const account = {
  id: "db",
  sessionVersion: 0,
  username,
  displayName: "DB",
  role: "customer_service",
  status: "active",
  createdAt: new Date(),
  passwordHash: hash("db-fixture")
};
function setup(row) {
  const service = new AdminAuthService({ adminAccount: { findUnique: async () => row } });
  async function login(password) {
    const { challengeId, nonce } = (await service.createChallenge({ username })).data;
    return service.adminLogin({ username, challengeId, proof: hash(hash(password) + "." + nonce) });
  }
  return {
    login,
    service,
    replace: (value) => {
      row = value;
    }
  };
}
test("database role and password take precedence", async () => {
  const { login, service, replace } = setup(account);
  const session = (await login("db-fixture")).data;
  assert.equal(session.profile.role, "customer_service");
  assert.equal((await login("env-fixture")).code, 401);
  replace({ ...account, status: "disabled" });
  assert.equal((await login("env-fixture")).code, 403);
  assert.equal((await service.adminRefresh({ refreshToken: session.refreshToken })).code, 403);
});
test("missing accounts never fall back to configured owners", async () => {
  const { login } = setup(null);
  assert.equal((await login("env-fixture")).code, 401);
});
test("deletion and replacement invalidate old sessions", async () => {
  const { login, service, replace } = setup(account);
  const session = (await login("db-fixture")).data;
  assert.equal((await service.parseAccessToken(session.accessToken)).role, "customer_service");
  replace(null);
  await assert.rejects(service.parseAccessToken(session.accessToken));
  replace({ ...account, id: "new" });
  assert.equal((await service.adminRefresh({ refreshToken: session.refreshToken })).code, 401);
  await assert.rejects(service.parseAccessToken(session.accessToken));
});
