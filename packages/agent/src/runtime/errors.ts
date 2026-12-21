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
