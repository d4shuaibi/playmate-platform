import { z } from "zod";
import type { ToolDefinition } from "./types";

/**
 * 商品域工具（第1周：商品查询工具；阶段成果「自主查询商品并完成推荐」的核心）。
 * 数据来源：现有 services/api 的商品接口（/api/mini/products、/api/mini/products/:id），
 * 通过内网 HTTP 调用复用业务逻辑（上架/售罄/分类过滤由业务接口保证），不要在 Agent 里另写 SQL。
 */

/** search_products 入参：关键词与分类至少给一个，避免全表推荐。 */
const searchProductsArgs = z.object({
  /** 搜索关键词：游戏名/服务名，如「王者荣耀」「上分」 */
  keyword: z.string().trim().max(50).default(""),
  /** 商品分类 ID（来自 list_product_categories 或对话上下文） */
  categoryId: z.string().trim().default(""),
  /** 预算上限（元）：用户说「50 以内」时填入；服务端再过滤 */
  maxPrice: z.number().positive().optional()
});

/** get_product_detail 入参 */
const getProductDetailArgs = z.object({
  /** 商品 ID：必须来自前序工具返回或用户消息中明确给出，禁止模型编造 */
  productId: z.string().trim().min(1)
});

/** list_product_categories 入参（无参数也要给空 schema，保证协议一致） */
const listCategoriesArgs = z.object({});

/**
 * 商品搜索工具（只读）。
 * execute 实现步骤：
 * 1. 拼接 `/api/mini/products?keyword=&categoryId=` 请求业务 API（带超时与 signal）。
 * 2. 只保留推荐所需字段：id/name/price/originPrice/sales/stockText/soldOut/badges/descriptionLines 首行。
 * 3. maxPrice 在结果上二次过滤；soldOut=true 的标记「已售罄」但可返回（模型应主动提示）。
 * 4. content 输出紧凑 JSON 数组（控制长度）；data 保留完整结构供前端商品卡片使用。
 */
export const searchProductsTool: ToolDefinition<z.infer<typeof searchProductsArgs>> = {
  name: "search_products",
  description:
    "搜索可购买的陪玩/代练商品。用户表达想找服务、询问价格、比较套餐时使用；不要用于查询已下单的订单。",
  argsSchema: searchProductsArgs,
  readonly: true,
  execute: async (args, context) => {
    throw new Error("Not implemented: searchProductsTool.execute", { cause: { args, context } });
  }
};

/** 商品详情工具（只读）：用户指定某个商品或需要规则/须知细节时调用。 */
export const getProductDetailTool: ToolDefinition<z.infer<typeof getProductDetailArgs>> = {
  name: "get_product_detail",
  description:
    "获取单个商品的完整详情（价格、服务规则、须知、库存状态）。推荐后用户追问细节或下单前核对时使用。",
  argsSchema: getProductDetailArgs,
  readonly: true,
  execute: async (args, context) => {
    throw new Error("Not implemented: getProductDetailTool.execute", { cause: { args, context } });
  }
};

/** 分类列表工具（只读）：用户不知道有哪些服务类型时调用。 */
export const listProductCategoriesTool: ToolDefinition<z.infer<typeof listCategoriesArgs>> = {
  name: "list_product_categories",
  description:
    "列出全部可用商品分类。用户问「你们有什么游戏/服务」时先调用本工具再按分类搜索商品。",
  argsSchema: listCategoriesArgs,
  readonly: true,
  execute: async (args, context) => {
    throw new Error("Not implemented: listProductCategoriesTool.execute", {
      cause: { args, context }
    });
  }
};

/** 导出商品域工具集合，供 ToolRegistry.registerAll 使用。 */
export const productTools = [listProductCategoriesTool, searchProductsTool, getProductDetailTool];
