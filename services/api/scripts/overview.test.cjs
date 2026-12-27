// Run after build and db push on an isolated local MySQL instance.
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { randomUUID, createHash } = require("node:crypto");
const url = new URL(process.env.DATABASE_URL);
assert.equal(url.hostname, "127.0.0.1");
assert.equal(url.pathname, "/playmate_overview_test");
const { NestFactory } = require("@nestjs/core");
const { AppModule } = require("../dist/modules/app/app.module");
const { PrismaService } = require("../dist/prisma/prisma.service");
const hash = (s) => createHash("sha256").update(s).digest("hex");
test("owner-only reporting, Beijing boundaries, event accounting and pending queues", async () => {
  const app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
  app.setGlobalPrefix("api");
  await app.listen(0, "127.0.0.1");
  const db = app.get(PrismaService);
  const origin = (await app.getUrl()) + "/api";
  const prefix = randomUUID();
  const userId = prefix;
  try {
    async function post(route, body) {
      const r = await fetch(origin + "/auth/admin/" + route, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body)
      });
      const json = await r.json();
      assert.equal(json.code, 0, json.message);
      return json.data;
    }
    async function login(role) {
      const username = prefix + role,
        passwordHash = hash(randomUUID());
      await db.adminAccount.create({ data: { role, displayName: "QA", username, passwordHash } });
      const { challengeId, nonce } = await post("challenge", { username });
      return (
        await post("login", { username, challengeId, proof: hash(passwordHash + "." + nonce) })
      ).accessToken;
    }
    const get = (token, from = "2024-02-29", to = from) =>
      fetch(origin + "/overview?from=" + from + "&to=" + to, {
        headers: token ? { Authorization: "Bearer " + token } : {}
      });
    assert.equal((await get()).status, 401);
    for (const role of ["admin", "customer_service"])
      assert.equal((await get(await login(role))).status, 403);
    const owner = await login("owner");
    for (const [from, to] of [
      ["2024-02-30"],
      ["2024-03-02", "2024-03-01"],
      ["2023-01-01", "2024-12-31"]
    ])
      assert.equal((await get(owner, from, to)).status, 400);
    const read = async (...args) => {
      const res = await get(owner, ...args);
      assert.equal(res.status, 200);
      assert.match(res.headers.get("cache-control"), /no-store/);
      return (await res.json()).data;
    };
    const before = await read();
    const start = new Date("2024-02-28T16:00:00Z"),
      early = new Date(+start - 1),
      next = new Date(+start + 86400000);
    await db.user.create({ data: { id: userId, createdAt: start } });
    const order = (n, data) => ({
      id: prefix + n,
      orderNo: prefix + n,
      userId,
      serviceTitle: "QA",
      createdBy: userId,
      createdAt: start,
      status: "pendingTake",
      packageTag: "test",
      amount: 12.34,
      paidAmount: 12.34,
      payMethod: "test",
      coverImage: "",
      quantityText: "1",
      ...data
    });
    await db.bizOrder.createMany({
      data: [
        order(1, {
          createdAt: early,
          paidAt: start,
          refundStatus: "approved",
          refundedAt: next,
          status: "cancelled"
        }),
        order(2, { paidAt: start, refundStatus: "pending" }),
        order(3, { status: "done", rating: 5, complaint: "test" }),
        order(4, {
          createdAt: early,
          paidAt: early,
          refundStatus: "approved",
          refundedAt: start,
          status: "cancelled"
        }),
        order(5, { status: "pendingPay", paidAmount: 0 })
      ]
    });
    const { current: c, previous, totals, trend, top } = await read();
    assert.equal(c.gross, 37.02);
    assert.equal(c.refunds, 12.34);
    assert.equal(c.net, 24.68);
    assert.equal(c.buyers, 1);
    assert.equal(c.ordersCount, 3);
    assert.equal(c.converted, 2);
    assert.equal(c.completed, 1);
    assert.equal(c.rating, 5);
    assert.equal(c.registrations, 1);
    assert.equal(c.legacyPaid, 1);
    assert.equal(previous.gross, 12.34);
    assert.equal(totals.pendingRefunds, before.totals.pendingRefunds + 1);
    assert.equal(totals.unassigned, before.totals.unassigned);
    assert.equal(trend.length, 24);
    assert.equal(trend[0].gross, c.gross);
    assert.equal(trend[0].registrations, 1);
    assert.equal(top[0].payments, 3);
    assert.equal((await read("2024-03-01")).current.net, -12.34);
    assert.equal((await read("2024-02-01", "2024-02-29")).trend.length, 29);
    const year = await read("2024-01-01", "2024-12-31");
    assert.equal(year.trend.length, 12);
    assert.equal(year.trend[2].refunds, 12.34);
  } finally {
    await db.bizOrder.deleteMany({ where: { userId } });
    await db.user.deleteMany({ where: { id: userId } });
    await db.adminAccount.deleteMany({ where: { username: { startsWith: prefix } } });
    await app.close();
  }
});
