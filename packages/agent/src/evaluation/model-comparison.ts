import type { EvalReport } from "./types";

/**
 * 模型对比（第6周：对比 Qwen、DeepSeek 的表现）。
 * 同一数据集、同一 mock 工具数据、同一评分器，分别跑两个模型，输出对比报告。
 */

export type ModelComparisonReport = {
  startedAt: string;
  datasetPath: string;
  models: string[];
  /** 每个模型一份完整报告 */
  reports: Record<string, EvalReport>;
  /** 对比结论：通过率/延迟/成本谁更优，以及差异最大的样本列表（便于人工分析） */
  summary: {
    bestPassRateModel: string;
    fastestModel: string;
    cheapestModel: string;
    /** 两模型得分差最大的前 N 个样本 ID（重点人工复核） */
    mostDivergentCaseIds: string[];
  };
};

/**
 * 执行对比：串行跑各模型（避免互相限流干扰延迟测量），汇总 summary。
 * 实现步骤：
 * 1. 遍历 providers：runEvalDataset 得到 EvalReport。
 * 2. 计算 bestPassRateModel/fastestModel/cheapestModel。
 * 3. 按 caseId 对齐各模型得分，计算分差并排序取前 20。
 * 4. 报告落盘 `evaluation/reports/compare-{timestamp}.json`。
 */
export const compareModels = async (params: {
  datasetPath: string;
  /** 每个候选模型一个已装配好的 runEvalDataset 执行函数（由调用方闭包绑定 runtime/judge） */
  runners: Record<string, () => Promise<EvalReport>>;
  reportDir?: string;
}): Promise<ModelComparisonReport> => {
  throw new Error("Not implemented: compareModels", { cause: params });
};
