import { expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { products, resolveProductScope } from "../../src/rag/product-scope";
const docs = JSON.parse(
  readFileSync(new URL("../../knowledge/landong.json", import.meta.url), "utf8")
) as { source: string; title: string }[];
it("covers the knowledge sources", () =>
  expect(
    [...new Set(docs.filter((d) => d.source.startsWith("product:")).map((d) => d.source))].sort()
  ).toEqual(products.map((p) => p.source).sort()));
it("matches each mode and platform to its source", () =>
  expect(
    products.every((p) =>
      docs.some(
        (d) => d.source === p.source && d.title.includes(p.mode) && d.title.includes(p.platform)
      )
    )
  ).toBe(true));
it("does not guess a platform for 物资搜撤", () =>
  expect(resolveProductScope("物资搜撤的目标物资归谁")).toMatchObject({
    kind: "ambiguous",
    candidates: [{ id: "P-71128" }, { id: "P-78093" }]
  }));
it("resolves a platform-specific mode", () =>
  expect(resolveProductScope("端游航天探路的物资归谁")).toMatchObject({
    kind: "product",
    product: { source: "product:P-16213" }
  }));
it("uses a selected product only when compatible", () => {
  expect(resolveProductScope("目标物资归谁", "P-71128")).toMatchObject({
    kind: "product",
    product: { id: "P-71128" }
  });
  expect(resolveProductScope("手游航天探路的物资归谁", "P-71128")).toEqual({ kind: "conflict" });
});
it("rejects unknown and unresolved scope", () => {
  expect(resolveProductScope("你好", "P-unknown")).toEqual({ kind: "invalid" });
  expect(resolveProductScope("物资归谁")).toEqual({ kind: "unresolved" });
});
it("does not select when multiple modes or platforms are mentioned", () => {
  expect(resolveProductScope("物资搜撤和航天探路")).toMatchObject({ kind: "ambiguous" });
  expect(resolveProductScope("端游手游物资搜撤")).toMatchObject({ kind: "ambiguous" });
});

it("使用后台在售目录，旧编号不能绕过下架", () => {
  const p = { id: "new", source: "product:new", platform: "端游" as const, mode: "新手教学" };
  expect(resolveProductScope("新手教学怎么换人", undefined, [p])).toEqual({
    kind: "product",
    product: p
  });
  expect(resolveProductScope("退款", products[0].id, [p])).toEqual({ kind: "invalid" });
});
