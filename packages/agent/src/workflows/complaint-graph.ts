import type { LLMProvider } from "../llm/types";
import type { KnowledgeBase } from "../rag/knowledge-base";
import type { ToolRegistry } from "../tools/registry";
import type { ComplaintState } from "./complaint-state";

/**
 * 售后投诉状态图（第4周：LangGraph.js Graph/Node/Edge/State）。
 *
 * 图结构：
 *   START → classify（投诉分类）
 *         → gather_facts（订单查询 + 售后规则检索）
 *         → draft_resolution（草拟处理方案）
 *         → 条件边：action ∈ {refund, complaint, escalate} → human_review（人工审核，interrupt 等待）
 *                  action = none → finalize
 *         → execute（执行退款/建投诉工单，幂等）
 *         → finalize（生成对客答复）→ END
 *
 * 与手写 Agent Loop 的关系：Loop 解决「开放式多步推理」，
 * 状态图解决「流程固定但要求可恢复、可审计、可人工接管」的售后流程，二者互补。
 */
export const buildComplaintGraph = (deps: {
  llm: LLMProvider;
  tools: ToolRegistry;
  knowledgeBase: KnowledgeBase;
  /** Checkpoint 存储（见 checkpointer.ts），恢复依赖它 */
  checkpointer: unknown;
}) => {
  /**
   * 实现步骤：
   * 1. 用 StateGraph + Annotation 定义状态通道（字段与 complaintStateSchema 对齐，默认覆盖更新）。
   * 2. 逐个实现节点函数（下方节点工厂），注册 addNode。
   * 3. addEdge/addConditionalEdges 连接上图；human_review 节点前配置 interruptBefore 实现等待。
   * 4. compile({ checkpointer }) 后返回，由 agent-chat-service 按 thread_id=sessionId 调用。
   */
  throw new Error("Not implemented: buildComplaintGraph", { cause: deps });
};

/** 节点：投诉分类。用 generateStructured 输出 category+confidence；confidence<0.6 直接 action=escalate。 */
export const classifyComplaintNode = (deps: {
  llm: LLMProvider;
}): ((state: ComplaintState) => Promise<Partial<ComplaintState>>) => {
  throw new Error("Not implemented: classifyComplaintNode", { cause: deps });
};

/** 节点：补齐事实。调用 get_order_detail（只读）+ knowledgeBase.retrieve(tags=["refund","after-sale"])。 */
export const gatherFactsNode = (deps: {
  tools: ToolRegistry;
  knowledgeBase: KnowledgeBase;
}): ((state: ComplaintState) => Promise<Partial<ComplaintState>>) => {
  throw new Error("Not implemented: gatherFactsNode", { cause: deps });
};

/** 节点：草拟方案。输入订单事实+规则原文，输出 draftResolution（答复文案 + 动作 + 依据），禁止超出规则承诺。 */
export const draftResolutionNode = (deps: {
  llm: LLMProvider;
}): ((state: ComplaintState) => Promise<Partial<ComplaintState>>) => {
  throw new Error("Not implemented: draftResolutionNode", { cause: deps });
};

/** 节点：人工审核。写入 humanReview.status=pending、phase=waiting_human；配合 interruptBefore 挂起，等待管理端审批后 resume。 */
export const humanReviewNode = (): ((
  state: ComplaintState
) => Promise<Partial<ComplaintState>>) => {
  throw new Error("Not implemented: humanReviewNode");
};

/** 节点：执行动作。仅当 humanReview.status=approved/modified 才执行；退款/投诉走写工具 + 幂等键；失败写 error 并 phase=failed。 */
export const executeResolutionNode = (deps: {
  tools: ToolRegistry;
}): ((state: ComplaintState) => Promise<Partial<ComplaintState>>) => {
  throw new Error("Not implemented: executeResolutionNode", { cause: deps });
};

/** 节点：收尾。生成最终答复（含处理结果/工单号/时效说明），phase=done。 */
export const finalizeNode = (): ((state: ComplaintState) => Promise<Partial<ComplaintState>>) => {
  throw new Error("Not implemented: finalizeNode");
};
