import type { ChatCompletionResult } from "../llm/types";
/**
 * Agent Runtime 统一错误类型（第2周）。
 * 每类错误对应不同的对客策略：可重试、可恢复、必须转人工。
 */

/** 超过最大执行步数：模型反复调工具没有收敛。应返回兜底话术并记录 trace，而不是继续烧钱。 */
export class MaxStepsExceededError extends Error {
  constructor(
    readonly steps: number,
    message = `Agent 超过最大执行步数: ${steps}`
  ) {
    super(message);
    this.name = "MaxStepsExceededError";
  }
}

/** 整体执行超时：中断后需要保留已产生的会话状态，支持用户重试。 */
export class AgentTimeoutError extends Error {
  constructor(readonly timeoutMs: number) {
    super(`Agent 执行超时: ${timeoutMs}ms`);
    this.name = "AgentTimeoutError";
  }
}

/** 工具参数不合法（JSON 解析失败或 Zod 校验失败）：通常应反馈给模型自我修正，而非直接报错给用户。 */
export class ToolArgumentsError extends Error {
  constructor(
    readonly toolName: string,
    message: string,
    options?: { cause?: unknown }
  ) {
    super(message, options);
    this.name = "ToolArgumentsError";
  }
}

/** 工具权限不足：越权调用（模型被注入诱导时最常见），记录安全日志。 */
export class ToolPermissionError extends Error {
  constructor(readonly toolName: string) {
    super(`无权执行工具: ${toolName}`);
    this.name = "ToolPermissionError";
  }
}

const reasons = new Map([
  ["length", "回答达到输出或上下文长度上限，内容不完整。请缩小问题范围或检查输出上限"],
  ["content_filter", "回答被模型内容过滤，请调整问题或联系人工客服"],
  ["insufficient_system_resource", "模型服务资源不足，请稍后重试"],
  ["stop", "模型结束原因与工具调用不匹配"],
  ["tool_calls", "模型缺少完整的工具调用"]
]);

/** [DONE] 只说明传输结束。异常时只显示状态码和用量，不直接记录服务端返回的原文。 */
export class IncompleteReplyError extends Error {
  constructor(reason: string, tokens?: number) {
    const code = /^[a-zA-Z0-9_-]{1,64}$/.test(reason) ? reason : "unknown";
    const usage = tokens === undefined ? "" : "，本轮输出 " + tokens + " Token";
    const detail = reasons.get(reason) ?? "模型提前停止，请检查结束原因";
    super(detail + "（finish_reason=" + code + usage + "）");
    this.name = "IncompleteReplyError";
  }
}

/** 两种调用模式使用同一判断，尤其不能把中途截断的参数交给业务工具。 */
export function requireCompleteReply({ finishReason, toolCalls, usage }: ChatCompletionResult) {
  if (finishReason === "stop" && !toolCalls.length) return;
  if (finishReason === "tool_calls" && toolCalls.length) return;
  throw new IncompleteReplyError(finishReason, usage?.completionTokens);
}
