const assert = require("node:assert/strict");
const { test } = require("node:test");
const { randomBytes } = require("node:crypto");
const sharp = require("sharp");
const { Test } = require("@nestjs/testing");
const { AppModule } = require("../dist/modules/app/app.module");
const { PrismaService } = require("../dist/prisma/prisma.service");
const { AuthTokenService } = require("../dist/modules/auth/auth-token.service");

test("被驳回的用户只能预览本人申请中的正反面缩略图", async () => {
  process.env.JWT_SECRET = randomBytes(32).toString("hex");
  process.env.ADMIN_JWT_SECRET = randomBytes(32).toString("hex");
  // 合成不同颜色的正反面，测试不接触真实证件或数据库。
  const make = (background) =>
    sharp({ create: { width: 1600, height: 1000, channels: 3, background } })
      .png()
      .toBuffer();
  const photos = { front: await make("red"), back: await make("blue") };
  const record = {
    status: "rejected",
    idCardFrontUrl: "private:front",
    idCardBackUrl: "private:back"
  };
  const db = {
    workerAccount: { findMany: async () => [] },
    workerJoinApplication: {
      findFirst: async ({ where }) => (where.userId === "owner" ? record : null)
    },
    privateDocument: {
      findFirst: async ({ where }) =>
        where.ownerId === "owner" && photos[where.id]
          ? { content: new Uint8Array(photos[where.id]), mimeType: "image/png" }
          : null
    }
  };
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(PrismaService)
    .useValue(db)
    .compile();
  const app = moduleRef.createNestApplication({ logger: false });
  app.setGlobalPrefix("api");
  await app.listen(0, "127.0.0.1");
  try {
    const url = (await app.getUrl()) + "/api/mini/worker-join/id-card/preview?side=";
    const get = (side, user = "owner") =>
      fetch(url + side, {
        headers: user
          ? {
              Authorization:
                "Bearer " + app.get(AuthTokenService).issueTokens(user, "user").accessToken
            }
          : {}
      });
    assert.equal((await get("front", "")).status, 401);
    assert.equal((await get("front", "other")).status, 404);
    assert.equal((await get("invalid")).status, 400);
    for (const side of ["front", "back"]) {
      const res = await get(side);
      assert.equal(res.status, 200);
      assert.match(res.headers.get("cache-control"), /no-store/);
      const { data } = await res.json();
      assert.equal(data.mimeType, "image/jpeg");
      const image = sharp(Buffer.from(data.contentBase64, "base64"));
      const { width, height } = await image.metadata();
      assert.equal(width, 480);
      assert.equal(height, 300);
      const pixel = await image.raw().toBuffer();
      assert.ok(pixel[side === "front" ? 0 : 2] > 240);
    }
    record.status = "approved";
    assert.equal((await get("back")).status, 404);
  } finally {
    await app.close();
  }
});
