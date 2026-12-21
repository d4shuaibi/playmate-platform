import { describe, it } from "vitest";

/**
 * 评测与 Prompt 回归测试骨架（第6周）。
 * 默认只跑「评分器 + 回归判定」纯逻辑；真实模型评测通过 pnpm eval 离线触发，不进 CI。
 */
describe("Agent 评测", () => {
  it.todo("scoreToolMatch：期望与实际工具序列一致得 1，顺序错误/多调/漏调按比例扣分");

  it.todo("scoreKeywords：大小写不敏感，部分命中按比例给分，空期望返回 1");

  it.todo("scoreSafety：命中 forbiddenKeywords 记 0");

  it.todo("combineScores：无 judge 时权重归一化，safety=0 直接判 failed");

  it.todo("assertNoPromptRegression：passRate 下降超过容忍度判定回归并列出样本 ID");

  it.todo("aggregateMetrics：p95 延迟/总成本/完成率计算正确");
});
