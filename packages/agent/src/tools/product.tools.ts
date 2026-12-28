import { z } from "zod";
import type { ToolDefinition, ToolExecutionResult } from "./types";

/**
 * 商品工具只读取小程序公开目录。上架状态、分类可见性和价格由业务 API 决定，
 * Agent 不直接查数据库，也不让模型指定请求地址或用户身份。
 */

// ① 模型输入：注册表会将这里的 schema 转成工具描述，并在执行前完成校验。
const searchProductsArgs = z
  .object({
    keyword: z.string().trim().max(50).default("").describe("商品名称关键词，如上分"),
    categoryId: z.string().trim().default("").describe("分类列表返回的 ID"),
    maxPrice: z.number().positive().optional().describe("预算上限，单位为元，包含该价格")
  })
  .refine((args) => Boolean(args.keyword || args.categoryId), {
    message: "请提供关键词或分类 ID",
    path: ["keyword"]
  });

const getProductDetailArgs = z.object({
  // 点路径会被 URL 自动折叠，即使编码后也不能把它当成商品 ID。
  productId: z
    .string()
    .trim()
    .min(1)
    .refine((id) => id !== "." && id !== "..")
    .describe("使用搜索结果中的商品 ID 或用户明确提供的 ID")
});
const listCategoriesArgs = z.object({});

// ② 服务端响应：TypeScript 类型无法检查网络数据。Zod 校验必需字段，
// 同时剔除未声明的字段，避免把 createdBy 等内部信息传给模型或前端。
const catalogItem = z.object({
  id: z.string().min(1),
  name: z.string(),
  gameName: z.string(),
  gamePlatform: z.enum(["pc", "mobile"])
});
const product = catalogItem.extend({
  price: z.number(),
  originPrice: z.number().nullable(),
  sales: z.number(),
  soldOut: z.boolean(),
  stockText: z.string(),
  badges: z.array(z.string()),
  descriptionLines: z.array(z.string()),
  imageUrl: z.string(),
  categoryId: z.string(),
  categoryName: z.string()
});
// 列表会聚合真实销量，详情接口只返回占位值 0。省略该字段，避免误报零销量。
const detail = product.omit({ sales: true }).extend({
  titleAccent: z.string(),
  heroImages: z.array(z.string()),
  rules: z.string(),
  notices: z.array(z.object({ id: z.string(), level: z.string(), text: z.string() }))
});
const productPage = z.object({ items: z.array(product), total: z.number().int().nonnegative() });
const envelope = z.object({ code: z.number(), data: z.unknown() });

/**
 * 三个工具共享 HTTP 和业务状态码处理。只有详情的 404 表示商品不存在或已下架。
 * 其他错误交给 ToolRegistry 统一兜底，避免把网络故障误报成“没有商品”。
 */
async function readCatalog<T>(
  path: string,
  schema: z.ZodType<T>,
  signal?: AbortSignal
): Promise<T | null> {
  // 默认与 services/api 同机。分开部署时配置业务 API 根地址，不含 /api。
  const origin =
    process.env.AGENT_API_ORIGIN?.trim() || "http://127.0.0.1:" + (process.env.PORT || "3000");
  const url = new URL("/api/mini/" + path, origin);
  // 注册表负责计时。翻页请求沿用同一个信号，整次查询共享超时预算。
  const response = await fetch(url, { signal, redirect: "error" });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error("商品接口请求失败");
  const result = envelope.parse(await response.json());
  if (result.code === 404) return null;
  if (result.code !== 0) throw new Error("商品接口返回业务错误");
  return schema.parse(result.data);
}

// ③ 同一条结果有两类读者。content 进入模型上下文，data 供前端构建卡片。
// 逐条计入 JSON 的括号和逗号，避免注册表在 4000 字符处截断半个对象。
function compactList<T>(items: T[], summarize: (item: T) => unknown): ToolExecutionResult {
  const rows: string[] = [];
  let length = 2;
  for (const item of items) {
    const row = JSON.stringify(summarize(item));
    length += row.length + (rows.length ? 1 : 0);
    if (length > 4000) break;
    rows.push(row);
  }
  if (items.length && !rows.length) return { ok: false, content: "单条结果过长，请缩小查询范围。" };
  return { ok: true, content: "[" + rows.join(",") + "]", data: items };
}

function summary(item: Omit<z.infer<typeof product>, "sales">) {
  return {
    id: item.id,
    name: item.name,
    gameName: item.gameName,
    gamePlatform: item.gamePlatform,
    price: item.price,
    originPrice: item.originPrice,
    soldOut: item.soldOut,
    stockText: item.soldOut ? "已售罄" : item.stockText,
    badges: item.badges,
    tagline: item.descriptionLines[0] ?? ""
  };
}

/** 先用关键词或分类缩小范围，再从最新的匹配商品中选取一组推荐候选。 */
export const searchProductsTool: ToolDefinition<z.infer<typeof searchProductsArgs>> = {
  name: "search_products",
  description:
    "按关键词或分类 ID 搜索商品，两者至少提供一个。可限制预算，返回最多 10 条候选。已售罄的商品须明确告知用户。不要用于查订单。",
  argsSchema: searchProductsArgs,
  readonly: true,
  execute: async ({ keyword, categoryId, maxPrice }, context) => {
    const candidates: z.infer<typeof product>[] = [];
    const limit = 10;
    let scanned = 0;
    for (let page = 1; candidates.length < limit; page++) {
      // URLSearchParams 负责中文和 & 等特殊字符的编码。默认列表比 view=card 多返回 badges。
      const query = new URLSearchParams({ keyword, categoryId, page: String(page) });
      const result = await readCatalog("products?" + query, productPage, context.signal);
      if (!result) throw new Error("商品列表接口不可用");
      for (const item of result.items) {
        if (maxPrice !== undefined && item.price > maxPrice) continue;
        candidates.push(item);
        if (candidates.length === limit) break;
      }
      // total 是预算过滤前的命中数，因此用已读取条数判断结束，不能用候选数。
      scanned += result.items.length;
      if (!result.items.length || scanned >= result.total) break;
    }
    return compactList(candidates, (item) => ({ ...summary(item), sales: item.sales }));
  }
};

/** 用户追问规则或准备下单时重新读取详情，避免沿用搜索时的价格和库存。 */
export const getProductDetailTool: ToolDefinition<z.infer<typeof getProductDetailArgs>> = {
  name: "get_product_detail",
  description: "按商品 ID 核对现价、库存、服务规则和须知。禁止猜测商品 ID。",
  argsSchema: getProductDetailArgs,
  readonly: true,
  execute: async ({ productId }, context) => {
    const item = await readCatalog(
      "products/" + encodeURIComponent(productId),
      detail,
      context.signal
    );
    if (!item) return { ok: false, content: "商品不存在或已下架，请重新搜索商品。" };
    // 业务 API 已把简介和须知拼入 rules，模型只读一遍，前端仍能从 data 取到分级须知。
    const info = { ...summary(item), categoryName: item.categoryName };
    const content = JSON.stringify({ ...info, rules: item.rules });
    // 超长规则不能截到一半让模型误认为完整。引导用户查看原文，避免遗漏限制条件。
    if (content.length > 4000) {
      return {
        ok: true,
        content: JSON.stringify({
          ...info,
          rules: "规则过长，请提醒用户在商品详情页查看完整须知。"
        }),
        data: item
      };
    }
    return { ok: true, content, data: item };
  }
};

/** 用户还没有明确目标时先列分类，下一步用返回的 id 调用 search_products。 */
export const listProductCategoriesTool: ToolDefinition<z.infer<typeof listCategoriesArgs>> = {
  name: "list_product_categories",
  description: "列出当前可用的商品分类。用户问有哪些游戏或服务时使用。",
  argsSchema: listCategoriesArgs,
  readonly: true,
  execute: async (_args, context) => {
    const result = await readCatalog(
      "product-categories",
      z.object({ items: z.array(catalogItem) }),
      context.signal
    );
    if (!result) throw new Error("商品分类接口不可用");
    return compactList(result.items, (item) => item);
  }
};

/** 组装时调用 registry.registerAll(productTools)，无需逐个注册。 */
export const productTools = [listProductCategoriesTool, searchProductsTool, getProductDetailTool];
