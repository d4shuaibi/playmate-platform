import { describe, it } from "vitest";

/**
 * Agent Loop 单元测试骨架（第2周）。
 * 测试替身：手写 FakeLLMProvider（按脚本返回 tool_calls/文本）+ 内存 ToolRegistry，
 * 不访问真实模型/Redis/数据库，保证 CI 可运行。
 */
describe("AgentRuntime（手写 Agent Loop）", () => {
  it.todo("无工具调用时：首轮直接返回答案，finishReason=completed");

  it.todo("连续工具调用：tool_calls → tool 结果回写 messages → 再次调用 LLM 直到最终答案");

  it.todo("messages 结构正确：assistant(tool_calls) 与 tool(tool_call_id) 一一对应，顺序完整");

  it.todo("超过 maxSteps：抛出/返回 max_steps 并保留已有 steps，不继续调用 LLM");

  it.todo("整体超时：LLM 迟迟不返回时按 timeoutMs 中断，finishReason=timeout");

  it.todo("LLM 可重试错误（429/5xx）：按 withRetry 重试成功；4xx 不重试");

  it.todo("工具执行抛异常：转换为 ok=false 的 tool 消息反馈给模型，Loop 不中断");

  it.todo("工具参数非法（坏 JSON/Zod 失败）：不执行工具函数，错误写回 tool 消息");

  it.todo("工具超时：单工具超过 timeoutMs 被中断并返回超时结果");

  it.todo("未注册工具/越权工具：返回安全错误提示，不产生副作用");

  it.todo("usage 聚合：多步 prompt/completion token 与 llmCalls/toolCalls 计数正确");

  it.todo("runStream：text_delta/tool_call_start/tool_call_end/done 事件顺序正确");
});
