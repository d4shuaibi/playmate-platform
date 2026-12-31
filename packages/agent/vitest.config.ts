import { defineConfig } from "vitest/config";

// Vitest 配置：单元测试 + Agent 评测共用一个 Runner。
// 评测数据集相关用例通过 `pnpm eval` 单独触发（调用真实模型，不进 CI 默认链路）。
export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    testTimeout: 30_000,
    // Agent 工具调用存在外部 IO，禁止并发互相污染会话/缓存。
    sequence: { concurrent: false }
  }
});
