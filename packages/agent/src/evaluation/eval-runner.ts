import type { AgentRuntime } from "../runtime/agent-loop";
import type { LLMProvider } from "../llm/types";
import type { EvalCase, EvalCaseResult, EvalReport } from "./types";

/**
 * 评测执行器（第6周：自建评测集 + 模型对比 + Prompt 回归）。
 * 用法：
 *   pnpm eval                      → 跑默认数据集（Qwen）
 *   对比实验：compareModels 分别跑 Qwen/DeepSeek，输出两份报告 + 对比结论。
 * 注意：评测用 mock 工具数据（fixture.mockToolData），禁止打真实生产接口/真实支付。
 */

/** 从 JSON 文件加载并校验数据集（字段缺失/ID 重复直接抛错，避免脏数据导致误评）。 */
export const loadEvalDataset = (filePath: string): Promise<EvalCase[]> => {
  throw new Error("Not implemented: loadEvalDataset", { cause: filePath });
};

/**
 * 执行单条样本。
 * 实现步骤：
 * 1. 按 fixture 构建 mock ToolRegistry（固定返回 mockToolData，保证可复现）。
 * 2. turns 前面的消息作为历史，最后一条作为当前输入，构造独立 AgentRuntime 实例运行。
 * 3. 记录 run 结果、耗时、成本；调用 scorers 计算得分（有 referenceAnswer 时调用 judgeAnswer）。
 * 4. 任何异常都转换为 failed 结果（不能因为单条失败中断整个评测）。
 */
export const runEvalCase = async (params: {
  runtime: AgentRuntime;
  judge?: LLMProvider;
  evalCase: EvalCase;
}): Promise<EvalCaseResult> => {
  throw new Error("Not implemented: runEvalCase", { cause: params });
};

/**
 * 执行整个数据集并生成报告。
 * 实现步骤：
 * 1. 串行/小并发（如 2）执行样本，避免触发模型限流影响评分稳定性。
 * 2. 汇总 passRate、平均分、分类通过率、平均/p95 延迟、总成本（aggregateMetrics 可复用）。
 * 3. 报告写入 `evaluation/reports/{model}-{timestamp}.json`，供模型对比与历史趋势查看。
 */
export const runEvalDataset = async (params: {
  runtime: AgentRuntime;
  judge?: LLMProvider;
  datasetPath: string;
  modelName: string;
  reportDir?: string;
}): Promise<EvalReport> => {
  throw new Error("Not implemented: runEvalDataset", { cause: params });
};

/**
 * Prompt 回归测试入口（Vitest 调用）。
 * 规则：当前 prompt 的报告 vs 基线报告（baselinePath），
 * passRate 下降超过容忍度（如 0.03）或 safetyScore 出现 0 的样本即判定回归失败。
 */
export const assertNoPromptRegression = (params: {
  baseline: EvalReport;
  current: EvalReport;
  tolerance?: number;
}): { passed: boolean; regressions: string[] } => {
  throw new Error("Not implemented: assertNoPromptRegression", { cause: params });
};
