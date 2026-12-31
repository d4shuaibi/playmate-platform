import type { ToolContext, ToolDefinition } from "../tools/types";

/**
 * 工具权限隔离（第7周：工具权限隔离）。
 * 原则：
 * 1. 模型不可见即不可用：注册表生成 LLMToolSpec 时已按角色过滤，本模块做执行前二次校验（纵深防御）。
 * 2. 身份只信 ToolContext（JWT 注入），任何来自模型 arguments 的 userId/orderId 归属都需后端复核。
 * 3. 写操作必须满足：readonly=false 的工具 → 要求 confirmedByUser 或人工审核通过标记。
 */

/** 写操作授权凭证：由对话编排层在「用户明确确认」或「人工审核通过」后注入。 */
export type WriteAuthorization = {
  /** 用户在当前轮明确确认了写操作（如「确认退款」） */
  confirmedByUser: boolean;
  /** 人工审核通过的 threadId（退款/投诉动作必须） */
  approvedThreadId?: string;
};

/** 角色级工具策略：worker 与用户可见工具不同（如 worker 可查本人接单，user 可查本人买家订单）。 */
export const TOOL_ROLE_POLICY: Record<ToolContext["role"], { allow: string[]; deny: string[] }> = {
  user: {
    allow: [
      "list_product_categories",
      "search_products",
      "get_product_detail",
      "list_my_orders",
      "get_order_detail",
      "apply_refund",
      "submit_complaint"
    ],
    deny: []
  },
  worker: {
    allow: [
      "list_product_categories",
      "search_products",
      "get_product_detail",
      "list_my_orders",
      "get_order_detail"
    ],
    deny: ["apply_refund"]
  }
};

/** 校验角色是否允许调用工具；不在 allow 或命中 deny 时返回 false。 */
export const isToolAllowed = (tool: ToolDefinition<never>, context: ToolContext): boolean => {
  throw new Error("Not implemented: isToolAllowed", { cause: { tool, context } });
};

/** 写操作执行前断言：!readonly 且无有效授权时抛 ToolPermissionError（供 registry.execute 转成安全错误结果）。 */
export const assertWriteAuthorized = (
  tool: ToolDefinition<never>,
  authorization: WriteAuthorization | undefined
): void => {
  throw new Error("Not implemented: assertWriteAuthorized", { cause: { tool, authorization } });
};
