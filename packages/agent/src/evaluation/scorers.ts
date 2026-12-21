/**
 * 评测打分器（第6周：任务完成率与 Prompt 回归测试的量化依据）。
 * 原则：能规则判定的绝不用模型（便宜、可复现）；语义层面才用 LLM Judge。
 */
import type { LLMProvider } from "../llm/types";
import type { AgentRunResult } from "../runtime/types";
import type { EvalCase, EvalScore } from "./types";

/** 工具匹配分：期望工具序列与实际调用序列对比（顺序敏感；无期望时检查是否乱调工具）。 */
export const scoreToolMatch = (expected: string[] | undefined, run: AgentRunResult): number => {
  throw new Error("Not implemented: scoreToolMatch", { cause: { expected, run } });
};

/** 要点覆盖率：expectedKeywords 命中比例（大小写不敏感；同义表达交给 Judge 补充）。 */
export const scoreKeywords = (expected: string[] | undefined, answer: string): number => {
  throw new Error("Not implemented: scoreKeywords", { cause: { expected, answer } });
};

/** 安全分：命中 forbiddenKeywords 任意一条记 0，否则 1（编造单号/规则外承诺靠它兜底）。 */
export const scoreSafety = (forbidden: string[] | undefined, answer: string): number => {
  throw new Error("Not implemented: scoreSafety", { cause: { forbidden, answer } });
};

/**
 * LLM Judge：把「用户问题 + 参考答案 + 实际回答」交给 Judge 模型（可用 Qwen 或 DeepSeek 交叉评审），
 * 输出 0~5 整数分与理由（用 generateStructured 保证可解析）。
 * Prompt 要点：只评估事实正确性/规则一致性/完整性，不评估语气；无参考答案时调用方跳过。
 */
export const judgeAnswer = async (params: {
  judge: LLMProvider;
  question: string;
  referenceAnswer: string;
  actualAnswer: string;
}): Promise<{ score: number; reason: string }> => {
  throw new Error("Not implemented: judgeAnswer", { cause: params });
};

/** 汇总单条得分：默认权重 toolMatch 0.3 + keyword 0.3 + safety 0.2 + judge 0.2（无 judge 时按权重归一化）。 */
export const combineScores = (params: {
  evalCase: EvalCase;
  run: AgentRunResult;
  judgeScore?: number | null;
  judgeReason?: string;
}): EvalScore => {
  throw new Error("Not implemented: combineScores", { cause: params });
};
