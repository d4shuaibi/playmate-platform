import type { TokenUsage } from "../llm/types";

/**
 * 成本与延迟度量（第6周：测量响应延迟、成本、任务完成率）。
 * 单价按「元 / 千 token」配置（价格随厂商调整，建议放环境变量或配置表，不要写死在业务逻辑里）。
 */

/** 模型单价表：prompt/completion 分开计价。 */
export type ModelPricing = {
  /** 输入单价（元/千 token） */
  inputPer1k: number;
  /** 输出单价（元/千 token） */
  outputPer1k: number;
};

/** 默认参考价（示例值，使用前必须按厂商最新价格核对）。 */
export const DEFAULT_PRICING: Record<string, ModelPricing> = {
  "qwen-plus": { inputPer1k: 0.0008, outputPer1k: 0.002 },
  "qwen-vl-plus": { inputPer1k: 0.0015, outputPer1k: 0.0045 },
  "deepseek-chat": { inputPer1k: 0.001, outputPer1k: 0.002 },
  "text-embedding-v4": { inputPer1k: 0.0005, outputPer1k: 0 },
  "text-embedding-v3": { inputPer1k: 0.0005, outputPer1k: 0 }
};

/** 计算单次调用成本（元）：promptTokens/1000*input + completionTokens/1000*output；未知模型返回 null 并告警。 */
export const estimateCost = (
  model: string,
  usage: TokenUsage,
  pricing?: Record<string, ModelPricing>
): number | null => {
  throw new Error("Not implemented: estimateCost", { cause: { model, usage, pricing } });
};

/** 一次对话的运行指标（写入 Langfuse/日志/评测报告）。 */
export type RunMetrics = {
  sessionId: string;
  model: string;
  /** 首 token 延迟（流式场景核心体验指标） */
  timeToFirstTokenMs?: number;
  /** 整体耗时 */
  totalDurationMs: number;
  llmCalls: number;
  toolCalls: number;
  usage: TokenUsage;
  /** 估算成本（元） */
  costCny: number | null;
  /** 任务是否完成（由评测/规则判定：completed 且无 error） */
  taskCompleted: boolean;
};

/** 汇总多次运行的指标：平均/ p95 延迟、总成本、完成率（评测报告直接使用）。 */
export const aggregateMetrics = (
  runs: RunMetrics[]
): {
  count: number;
  avgDurationMs: number;
  p95DurationMs: number;
  totalCostCny: number;
  taskCompletionRate: number;
} => {
  throw new Error("Not implemented: aggregateMetrics", { cause: runs });
};
