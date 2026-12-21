import { z } from "zod";

/**
 * 售后投诉工作流状态（第4周：LangGraph State）。
 * 状态在节点间流转并落 Checkpoint；所有字段可序列化（JSON），保证可恢复。
 */

/** 投诉类型：决定后续处理策略与知识库检索标签。 */
export const complaintCategorySchema = z.enum([
  "not_started", // 未开始服务/打手未接单
  "bad_service", // 服务质量/态度问题
  "not_fulfilled", // 未达约定目标（炸单/未上分）
  "refund_request", // 明确要退款
  "other"
]);

export const complaintStateSchema = z.object({
  /** 会话与订单上下文 */
  sessionId: z.string(),
  userId: z.string(),
  orderId: z.string().optional(),
  /** 用户原始诉求（最新一条投诉相关消息） */
  userRequest: z.string(),
  /** 节点1：分类结果与置信度（低置信度直接转人工） */
  category: complaintCategorySchema.optional(),
  categoryConfidence: z.number().min(0).max(1).optional(),
  /** 节点2：订单事实（由 get_order_detail 工具返回，模型不得篡改） */
  orderFacts: z
    .object({
      status: z.string(),
      paidAmount: z.number(),
      amount: z.number(),
      refundStatus: z.string(),
      workerName: z.string().optional()
    })
    .optional(),
  /** 节点2：检索到的售后规则（RAG 结果摘要，供草拟方案引用） */
  policyExcerpts: z.array(z.string()).default([]),
  /** 节点3：拟定的处理方案（给用户看的答复 + 拟执行动作） */
  draftResolution: z
    .object({
      replyText: z.string(),
      /** none=仅解释；refund=发起退款；complaint=生成投诉工单；escalate=转人工 */
      action: z.enum(["none", "refund", "complaint", "escalate"]),
      reason: z.string()
    })
    .optional(),
  /** 节点4：人工审核结果（pending 时工作流中断等待） */
  humanReview: z
    .object({
      status: z.enum(["pending", "approved", "rejected", "modified"]),
      reviewerId: z.string().optional(),
      comment: z.string().optional(),
      reviewedAt: z.number().optional()
    })
    .optional(),
  /** 节点5：执行回执（工具调用结果/工单号/退款单号） */
  executionResult: z
    .object({
      ok: z.boolean(),
      detail: z.string(),
      executedAt: z.number()
    })
    .optional(),
  /** 流程状态：running / waiting_human / done / failed */
  phase: z.enum(["running", "waiting_human", "done", "failed"]).default("running"),
  /** 错误信息（失败节点写入，便于恢复排查） */
  error: z.string().optional()
});

export type ComplaintState = z.infer<typeof complaintStateSchema>;
export type ComplaintCategory = z.infer<typeof complaintCategorySchema>;
