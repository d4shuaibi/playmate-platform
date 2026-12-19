// Run after building the API and syncing the schema to a disposable MySQL instance.
const assert = require("node:assert/strict");
const { randomUUID, createHash } = require("node:crypto");
const { NestFactory } = require("@nestjs/core");
const { AppModule } = require("../dist/modules/app/app.module");
const { PrismaService } = require("../dist/prisma/prisma.service");
const { test } = require("node:test");
const url = new URL(process.env.DATABASE_URL);
assert.equal(url.hostname, "127.0.0.1");
assert.equal(url.pathname, "/playmate_image_test");
const hash = (s) => createHash("sha256").update(s).digest("hex");
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64"
);
async function start(port = 0) {
  const app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
  app.setGlobalPrefix("api");
  await app.listen(port, "127.0.0.1");
  return app;
}
test("product image remains readable after restart and invalid uploads are rejected", async () => {
  let app = await start();
  try {
    const origin = await app.getUrl();
    const db = app.get(PrismaService);
    const username = randomUUID(),
      passwordHash = hash(randomUUID());
    await db.adminAccount.create({
      data: { username, passwordHash, role: "admin", displayName: "Test" }
    });
    async function post(path, body, token) {
      const res = await fetch(origin + "/api/" + path, {
        method: "POST",
        body: JSON.stringify(body),
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: "Bearer " + token } : {})
        }
      });
      const json = await res.json();
      assert.equal(json.code, 0, json.message);
      return json.data;
    }
    const { nonce, challengeId } = await post("auth/admin/challenge", { username });
    const { accessToken } = await post("auth/admin/login", {
      username,
      challengeId,
      proof: hash(passwordHash + "." + nonce)
    });
    async function upload(data) {
      const form = new FormData();
      form.append("file", new Blob([data], { type: "image/png" }), "sample.png");
      return fetch(origin + "/api/files/product-image", {
        method: "POST",
        body: form,
        headers: { Authorization: "Bearer " + accessToken }
      });
    }
    assert.equal((await upload("not an image")).status, 400);
    const saved = await (await upload(png)).json();
    assert.equal(saved.code, 0);
    const imageUrl = saved.data.url;
    assert.equal((await (await upload(png)).json()).data.url, imageUrl);
    const cat = await post("product-categories", { name: username }, accessToken);
    const transient = await fetch(origin + "/api/products", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + accessToken },
      body: JSON.stringify({
        name: username,
        imageUrl,
        heroImages: [origin + "/api/files/" + randomUUID()],
        categoryId: cat.id,
        categoryName: cat.name,
        price: 8
      })
    });
    assert.equal((await transient.json()).code, 400);
    const product = await post(
      "products",
      {
        name: username,
        imageUrl,
        heroImages: [imageUrl],
        categoryId: cat.id,
        categoryName: cat.name,
        price: 8
      },
      accessToken
    );
    await app.close();
    app = await start(Number(new URL(origin).port));
    const after = await (await fetch(origin + "/api/mini/products/" + product.id)).json();
    assert.equal(after.data.imageUrl, imageUrl);
    assert.deepEqual(after.data.heroImages, [imageUrl]);
    const downloaded = await fetch(imageUrl);
    assert.equal(downloaded.status, 200);
    assert.equal(downloaded.headers.get("content-type"), "image/png");
    assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()), png);
  } finally {
    await app.close();
  }
});
