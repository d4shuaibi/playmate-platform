import { z } from "zod";
import type { ToolDefinition } from "./types";

/**
 * 售后域工具（第2周定义、第4周接入投诉状态图与人工审核）。
 * 写操作红线：
 * - 退款/投诉属于影响资金与客服工单的敏感操作，readonly=false；
 * - 必须经过「用户明确确认」或「人工审核」后才允许真正执行（由工作流节点控制，不在工具内自作主张）；
 * - 执行必须带幂等键（sessionId + orderId + action），防止模型重复调用造成重复退款。
 */

const applyRefundArgs = z.object({
  /** 目标订单 ID（必须先通过 get_order_detail 核实归属与状态） */
  orderId: z.string().trim().min(1),
  /** 退款原因（用户原话摘要，≤200 字） */
  reason: z.string().trim().min(1).max(200),
  /** 用户是否已在对话中明确确认申请退款；false 时工具直接拒绝执行 */
  userConfirmed: z.boolean()
});

const submitComplaintArgs = z.object({
  orderId: z.string().trim().min(1),
  /** 投诉内容（≤500 字，对齐后端 feedback 校验） */
  content: z.string().trim().min(1).max(500),
  userConfirmed: z.boolean()
});

/**
 * 退款申请工具（写操作）。
 * execute 实现步骤：
 * 1. userConfirmed !== true → 返回 ok=false，提示先向用户确认金额与订单。
 * 2. 调 get_order_detail 逻辑复核：已支付、未取消、无进行中/已完成退款（与后端规则一致）。
 * 3. 走第4周 complaint-graph 的 human_review 节点（或人工接管）后再调用后端 `/api/mini/orders/:id/refund`。
 * 4. 用 security/idempotency.ts 保证同订单同动作只执行一次；返回执行回执。
 */
export const applyRefundTool: ToolDefinition<z.infer<typeof applyRefundArgs>> = {
  name: "apply_refund",
  description:
    "为当前用户的已支付订单提交退款申请。调用前必须：1) 用 get_order_detail 核实订单；2) 向用户说明金额并获得明确同意（userConfirmed=true）。禁止在用户未确认时调用。",
  argsSchema: applyRefundArgs,
  readonly: false,
  execute: async (args, context) => {
    throw new Error("Not implemented: applyRefundTool.execute", { cause: { args, context } });
  }
};

/**
 * 投诉提交工具（写操作）：对应后端 `POST /api/mini/orders/:id/feedback`（kind=complaint）。
 * 提交后由客服处理，Agent 应告知用户处理时效并生成投诉工单卡片。
 */
export const submitComplaintTool: ToolDefinition<z.infer<typeof submitComplaintArgs>> = {
  name: "submit_complaint",
  description:
    "提交订单投诉/售后申诉。适用于服务未完成、打手态度、战利品不符等需要平台介入的场景；需要用户确认内容后提交。",
  argsSchema: submitComplaintArgs,
  readonly: false,
  execute: async (args, context) => {
    throw new Error("Not implemented: submitComplaintTool.execute", { cause: { args, context } });
  }
};

export const afterSalesTools = [applyRefundTool, submitComplaintTool];
