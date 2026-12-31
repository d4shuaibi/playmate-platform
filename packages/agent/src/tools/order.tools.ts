import { z } from "zod";
import type { ToolDefinition } from "./types";

/**
 * 订单域工具（第1周：订单查询工具）。
 * 数据来源：现有订单接口（/api/mini/orders、/api/mini/orders/:id）。
 * 安全红线：userId 只能取 ToolContext.userId（JWT 注入），工具入参绝不接受用户 ID，防止越权查单。
 */

const listMyOrdersArgs = z.object({
  /** 状态过滤：与业务枚举一致 */
  status: z
    .enum(["pendingPay", "pendingTake", "serving", "pendingDone", "done", "cancelled"])
    .optional(),
  /** 订单号/游戏 ID 关键词（用户报单号时优先用 get_order_detail） */
  keyword: z.string().trim().max(64).default(""),
  /** 返回条数，默认 5，最大 20（控制上下文长度） */
  limit: z.number().int().min(1).max(20).default(5)
});

const getOrderDetailArgs = z.object({
  /** 订单 ID（业务主键）；用户给的是 orderNo 时先用 list_my_orders(keyword) 找到 ID */
  orderId: z.string().trim().min(1)
});

/**
 * 我的订单列表（只读）。
 * execute 实现步骤：
 * 1. 携带 context.userId 的服务端凭证调用 `/api/mini/orders`（内部服务间鉴权方式自行约定）。
 * 2. 映射为模型友好字段：orderId/orderNo/状态中文/服务标题/金额/实付/创建时间/退款状态/打手名。
 * 3. content 为紧凑 JSON；空结果明确返回「没有符合条件的订单」，避免模型编造。
 */
export const listMyOrdersTool: ToolDefinition<z.infer<typeof listMyOrdersArgs>> = {
  name: "list_my_orders",
  description:
    "查询当前登录用户自己的订单列表（可按状态/关键词过滤）。用户问「我的订单怎么样了」「我有哪些进行中的服务」时使用；只能查本人订单。",
  argsSchema: listMyOrdersArgs,
  readonly: true,
  execute: async (args, context) => {
    throw new Error("Not implemented: listMyOrdersTool.execute", { cause: { args, context } });
  }
};

/**
 * 订单详情（只读）：进度、支付、退款、评价/投诉状态等售后判断都依赖它。
 * 后端已做归属校验（非本人返回 403），工具需把 403 转成「订单不存在或不属于当前用户」。
 */
export const getOrderDetailTool: ToolDefinition<z.infer<typeof getOrderDetailArgs>> = {
  name: "get_order_detail",
  description:
    "查询当前用户某一笔订单的完整详情（状态进度、金额、支付/退款状态、指派打手、评价投诉）。处理售后问题前必须先调用。",
  argsSchema: getOrderDetailArgs,
  readonly: true,
  execute: async (args, context) => {
    throw new Error("Not implemented: getOrderDetailTool.execute", { cause: { args, context } });
  }
};

export const orderTools = [listMyOrdersTool, getOrderDetailTool];
