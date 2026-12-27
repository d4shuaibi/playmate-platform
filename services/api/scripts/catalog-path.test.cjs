const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { PrismaClient } = require("@prisma/client");
const { ProductService } = require("../dist/modules/product/product.service");
const {
  ProductCategoryService
} = require("../dist/modules/product-category/product-category.service");
const { MiniCatalogController } = require("../dist/modules/mini-catalog/mini-catalog.controller");
const { OrderService } = require("../dist/modules/order/order.service");
const ok = (r) => {
  assert.equal(r.code, 0, r.message);
  return r.data;
};
test("三级目录、同名分类、商品继承、订单快照及禁用保护", async (t) => {
  const url = new URL(process.env.DATABASE_URL);
  assert.equal(url.hostname, "127.0.0.1");
  assert.equal(url.pathname, "/playmate_test");
  const db = new PrismaClient();
  t.after(() => db.$disconnect());
  const cats = new ProductCategoryService(db),
    goods = new ProductService(db),
    orders = new OrderService(goods, db, null),
    mini = new MiniCatalogController(cats, goods);
  const id = randomUUID();
  await db.user.create({ data: { id, wechatOpenId: id } });
  const base = { gameName: "三角洲行动", name: id, gamePlatform: "pc", createdBy: id };
  const pc = ok(await cats.createCategory(base));
  const mobile = ok(await cats.createCategory({ ...base, gamePlatform: "mobile" }));
  const other = ok(await cats.createCategory({ ...base, gameName: "新游戏" + id }));
  assert.equal((await cats.createCategory(base)).code, 409);
  assert.equal((await cats.createCategory({ ...base, gamePlatform: "bad" })).code, 400);
  const make = async (c) => {
    const item = ok(
      await goods.createProduct({
        name: id,
        imageUrl: "cover.png",
        heroImages: ["hero.png"],
        categoryId: c.id,
        categoryName: "伪造",
        price: 10,
        createdBy: id
      })
    );
    assert.equal(item.categoryName, id);
    ok(await goods.enableProduct(item.id));
    return item;
  };
  const item = await make(pc);
  const disposable = await make(mobile);
  await make(other);
  const find = async (platform) =>
    ok(
      await goods.listProducts(
        {
          gamePlatform: platform,
          gameName: base.gameName,
          status: "enabled",
          name: id,
          publicOnly: true
        },
        true
      )
    ).items;
  assert.deepEqual(
    (await find("pc")).map((v) => v.id),
    [item.id]
  );
  assert.equal((await find("mobile"))[0].categoryId, mobile.id);
  const input = {
    productId: item.id,
    price: 10,
    gameId: "tester",
    region: "微信",
    accepted: true,
    rules: item.rules
  };
  const order = ok(await orders.createMiniOrder(id, input));
  assert.equal(order.gamePlatform, "pc");
  assert.equal((await cats.deleteProductCategory(mobile.id)).code, 409);
  assert.equal((await goods.deleteProduct(item.id)).code, 409);
  assert.equal(
    (await db.bizOrder.findUniqueOrThrow({ where: { id: order.id } })).productId,
    item.id
  );
  await db.clubFavorite.create({ data: { userId: id, kind: "product", target: disposable.id } });
  const results = await Promise.all([
    goods.deleteProduct(disposable.id),
    goods.deleteProduct(disposable.id)
  ]);
  assert.deepEqual(results.map((r) => r.code).sort(), [0, 404]);
  assert.equal(await db.clubFavorite.count({ where: { target: disposable.id } }), 0);
  assert.equal((await mini.detail(disposable.id)).code, 404);
  assert.equal((await find("mobile")).length, 0);
  ok(await cats.deleteProductCategory(mobile.id));
  assert.equal((await cats.deleteProductCategory(mobile.id)).code, 404);

  ok(await cats.updateCategory(pc.id, { ...base, name: "改名" + id, gamePlatform: "mobile" }));
  const updated = ok(await mini.detail(item.id));
  assert.equal(updated.gamePlatform, "mobile");
  assert.equal(updated.categoryName, "改名" + id);
  assert.notEqual((await orders.createMiniOrder(id, input)).code, 0);
  const snapshot = ok(await orders.getOrder(order.id));
  assert.equal(snapshot.gamePlatform, "pc");
  assert.equal(snapshot.gameName, base.gameName);
  assert.equal(snapshot.categoryName, id);
  ok(await cats.disableCategory(pc.id));
  assert.equal((await mini.detail(item.id)).code, 404);
  assert.notEqual((await orders.createMiniOrder(id, { ...input, rules: updated.rules })).code, 0);
  assert.equal(ok(await goods.listProducts({ publicOnly: true, categoryId: pc.id })).total, 0);
});
