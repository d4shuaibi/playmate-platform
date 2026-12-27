const assert = require("node:assert/strict");
const { test } = require("node:test");
const { randomBytes, randomUUID } = require("node:crypto");
const jwt = require("jsonwebtoken");
const { Test } = require("@nestjs/testing");
const { AppModule } = require("../dist/modules/app/app.module");
const { PrismaService } = require("../dist/prisma/prisma.service");

test("错误响应与日志按追踪号关联，拒绝无效凭证，不记录请求数据", async () => {
  process.env.JWT_SECRET = randomBytes(32).toString("hex");
  process.env.ADMIN_JWT_SECRET = randomBytes(32).toString("hex");
  const records = [];
  const logger = Object.fromEntries(
    ["log", "debug", "verbose", "warn", "error", "fatal"].map((level) => [
      level,
      (...args) => records.push(args)
    ])
  );
  // 用空商品库覆盖 Prisma，测试不能连接开发库或生产库。
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(PrismaService)
    .useValue({
      workerAccount: { findMany: async () => [] },
      product: { findUnique: async () => null }
    })
    .compile();
  const app = moduleRef.createNestApplication({ logger, rawBody: true });
  app.setGlobalPrefix("api");
  await app.listen(0, "127.0.0.1");
  try {
    const origin = await app.getUrl();
    const marker = randomUUID();
    const token = (typ, expiresIn) =>
      jwt.sign({ typ, sub: marker, role: "user" }, process.env.JWT_SECRET, { expiresIn });
    const invalid = ["", "malformed-" + marker, token("access", -60), token("refresh", 60)];
    const ids = new Set();
    const phone = ["139", "0000", "1234"].join("");
    const cases = [
      ...invalid.map((value) => ({ path: "mini/orders", value, status: 401 })),
      { path: "mini/products/" + marker, status: 200, code: 404 },
      { path: "wechat-pay/notify", status: 500, code: "FAIL", body: { phone, marker } }
    ];
    for (const { path, value, status, code, body } of cases) {
      const response = await fetch(origin + "/api/" + path + "?q=" + marker, {
        method: body ? "POST" : "GET",
        headers: {
          "Content-Type": "application/json",
          ...(value ? { Authorization: "Bearer " + value } : {})
        },
        body: JSON.stringify(body)
      });
      const trace = response.headers.get("x-request-id");
      assert.equal(response.status, status);
      assert.ok(trace && !ids.has(trace));
      ids.add(trace);
      assert.ok(records.some(([entry]) => entry?.traceId === trace));
      const result = await response.json();
      if (code !== undefined) assert.equal(result.code, code);
      if (code !== "FAIL") assert.equal(result.traceId, trace);
      const text = JSON.stringify([records, result]);
      for (const sensitive of [marker, phone, ...invalid.filter(Boolean)])
        assert.ok(!text.includes(sensitive));
    }
  } finally {
    await app.close();
  }
});
