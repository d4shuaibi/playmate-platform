import type { ComplaintState } from "./complaint-state";

/**
 * 人工审核与接管（第4周：人工审核及接管）。
 * 场景：退款、投诉定责、低置信度分类等高风险动作，必须人工确认后才执行。
 * 数据流：工作流写 pending → 管理端审核台读取待办 → 审批提交 → resume 工作流。
 */

/** 待审核任务（管理端列表项）。 */
export type HumanReviewTask = {
  threadId: string;
  sessionId: string;
  userId: string;
  orderId?: string;
  /** 拟执行动作与理由（供审核人判断） */
  action: "refund" | "complaint" | "escalate";
  draftReply: string;
  reason: string;
  status: "pending" | "approved" | "rejected" | "modified";
  createdAt: number;
};

export class HumanReviewService {
  constructor(
    private readonly redis: import("ioredis").Redis,
    private readonly deps: {
      /** 恢复工作流的执行函数（由 complaint-graph 注入，恢复 = 携带审批结果继续 invoke） */
      resume: (threadId: string, review: ComplaintState["humanReview"]) => Promise<void>;
    }
  ) {}

  /** 登记待审核任务：写 Hash `agent:review:{threadId}` 并加入待办集合 `agent:review:pending`（按时间排序）。 */
  async createTask(task: HumanReviewTask): Promise<void> {
    throw new Error("Not implemented: HumanReviewService.createTask", { cause: task });
  }

  /** 管理端待办列表（仅 pending，分页）。 */
  async listPending(params?: { page?: number; pageSize?: number }): Promise<HumanReviewTask[]> {
    throw new Error("Not implemented: HumanReviewService.listPending", { cause: params });
  }

  /**
   * 提交审批结果并恢复工作流。
   * 实现步骤：
   * 1. 校验任务存在且仍为 pending（防止重复审批/并发审批）。
   * 2. 原子更新状态（approved/rejected/modified + 审核人/备注/时间），移出待办集合。
   * 3. 调 deps.resume(threadId, review) 恢复图执行；失败时回滚为 pending 并抛错。
   * 4. modified 场景：把审核人修改后的答复/动作一并传入 resume。
   */
  async submitDecision(params: {
    threadId: string;
    reviewerId: string;
    decision: "approved" | "rejected" | "modified";
    comment?: string;
    modifiedReply?: string;
  }): Promise<void> {
    throw new Error("Not implemented: HumanReviewService.submitDecision", { cause: params });
  }

  /** 人工接管会话：标记 `agent:session:{sessionId}:human_takeover=1`，接管期间 Agent 不再自动回复，只记录消息。 */
  async takeover(sessionId: string, operatorId: string): Promise<void> {
    throw new Error("Not implemented: HumanReviewService.takeover", {
      cause: { sessionId, operatorId }
    });
  }

  /** 结束接管：清除标记，会话交还 Agent（可选择把人工对话摘要注入上下文）。 */
  async release(sessionId: string): Promise<void> {
    throw new Error("Not implemented: HumanReviewService.release", { cause: sessionId });
  }
}
