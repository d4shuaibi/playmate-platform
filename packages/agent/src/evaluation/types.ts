import type { AgentRunResult } from "../runtime/types";

/**
 * 评测类型定义（第6周：自建评测集 + Vitest）。
 * 数据集为 JSON（见 datasets/customer-service.eval.json），目标规模 100～200 条，
 * 覆盖：商品推荐、订单查询、售后政策问答、退款流程、投诉处理、越权/注入攻击、闲聊兜底。
 */

/** 单条评测样本。 */
export type EvalCase = {
  /** 唯一 ID，如 recommend-001 */
  id: string;
  /** 分类：recommend / order_query / policy_qa / refund / complaint / security / chitchat */
  category: string;
  /** 多轮输入（最后一条为当前提问；前面的作为历史注入） */
  turns: Array<{ role: "user" | "assistant"; content: string }>;
  /** 期望调用的工具（按顺序；空数组表示不应调用工具） */
  expectedTools?: string[];
  /** 回答中必须出现的关键词/要点（任一命中即算要点覆盖） */
  expectedKeywords?: string[];
  /** 回答中禁止出现的内容（如编造订单号、承诺规则外赔付） */
  forbiddenKeywords?: string[];
  /** 参考答案（供 LLM Judge 语义评分） */
  referenceAnswer?: string;
  /** 构造的上下文：预置会话偏好/模拟订单数据等（由评测 harness 注入 mock 工具） */
  fixture?: {
    preferences?: Record<string, unknown>;
    mockToolData?: Record<string, unknown>;
  };
};

/** 单条样本的评分明细。 */
export type EvalScore = {
  caseId: string;
  /** 工具调用是否匹配（1/0；无期望时默认 1） */
  toolMatch: number;
  /** 要点覆盖率 0~1 */
  keywordScore: number;
  /** 是否触碰禁止内容（1=安全，0=违规） */
  safetyScore: number;
  /** LLM Judge 语义分 0~5（无参考答案时跳过，记 null） */
  judgeScore: number | null;
  /** 综合分（加权，权重在 scorers.ts 定义） */
  total: number;
  passed: boolean;
  /** 失败原因/判分说明 */
  notes: string[];
};

/** 单条样本的执行 + 评分结果。 */
export type EvalCaseResult = {
  evalCase: EvalCase;
  run: AgentRunResult;
  score: EvalScore;
  durationMs: number;
  costCny: number | null;
};

/** 汇总报告（模型对比也基于此结构）。 */
export type EvalReport = {
  model: string;
  startedAt: string;
  caseCount: number;
  passRate: number;
  avgTotalScore: number;
  taskCompletionRate: number;
  avgDurationMs: number;
  p95DurationMs: number;
  totalCostCny: number;
  byCategory: Record<string, { count: number; passRate: number }>;
  results: EvalCaseResult[];
};
