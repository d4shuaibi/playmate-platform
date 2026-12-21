import type { AgentEnv } from "../config/env";
import type { AgentRunResult } from "../runtime/types";

/**
 * Langfuse 可观测性（第6周：接入 Langfuse）。
 * 追踪层级：Trace（一次用户提问）→ Generation（每次 LLM 调用）→ Span（工具调用/RAG 检索）。
 * 上报内容：输入输出、模型、token 用量、耗时、错误、会话/用户标签；敏感字段（手机号/身份证）必须脱敏后再上报。
 * 未配置 Langfuse 时全部 no-op，不影响主流程。
 */

/** 一次对话的追踪句柄（结束必须调用 end，否则数据不完整）。 */
export type AgentTrace = {
  traceId: string;
  /** 记录一次 LLM 调用（含模型、messages、输出、usage、耗时） */
  recordGeneration(params: {
    name: string;
    model: string;
    input: unknown;
    output: unknown;
    usage?: { promptTokens: number; completionTokens: number; totalTokens: number };
    durationMs: number;
    level?: "DEFAULT" | "WARNING" | "ERROR";
  }): void;
  /** 记录一次工具调用或检索 Span */
  recordSpan(params: { name: string; input: unknown; output: unknown; durationMs: number }): void;
  /** 记录最终回答与整体评分（评测/用户点赞点踩可回写 score） */
  end(params: { output: unknown; error?: unknown; run?: AgentRunResult }): Promise<void>;
};

/** 创建 Langfuse 客户端（未配置返回 null）。单例使用，进程退出前调用 flush。 */
export const createLangfuseClient = (env: AgentEnv["langfuse"]): unknown | null => {
  throw new Error("Not implemented: createLangfuseClient", { cause: env });
};

/** 开启一次对话 Trace（未配置时返回 no-op 实现，保证调用方无需判空分支）。 */
export const startAgentTrace = (params: {
  client: unknown | null;
  sessionId: string;
  userId: string;
  /** 用户原始输入（上报前需脱敏） */
  input: string;
  /** 业务标签：channel=mini、role、模型版本等 */
  tags?: string[];
}): AgentTrace => {
  throw new Error("Not implemented: startAgentTrace", { cause: params });
};

/** 上报前脱敏：手机号/身份证号/token/订单敏感信息按规则打码。 */
export const sanitizeForTrace = (value: unknown): unknown => {
  throw new Error("Not implemented: sanitizeForTrace", { cause: value });
};
