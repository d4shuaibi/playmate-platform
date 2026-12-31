import type { ChatMessage, ToolCall } from "../llm/types";
import type { ToolExecutionResult } from "../tools/types";

/**
 * Agent Loop 的输入/输出/事件类型（第2周）。
 */

/** 一次工具调用的完整记录（用于 trace、评测断言、前端调试面板）。 */
export type AgentToolTrace = {
  /** 第几步（从 1 开始，每次 LLM 调用计一步） */
  step: number;
  call: ToolCall;
  result: ToolExecutionResult;
  /** 工具实际耗时（毫秒） */
  durationMs: number;
};

/** Agent 单步记录：一步 = 一次 LLM 调用 + 其触发的全部工具调用。 */
export type AgentStep = {
  step: number;
  /** 本步模型输出文本（可能为空，表示只调工具） */
  assistantText: string;
  toolCalls: AgentToolTrace[];
  /** 本步 LLM 耗时 */
  llmDurationMs: number;
};

/** run() 的最终返回。 */
export type AgentRunResult = {
  /** 最终对客回答文本 */
  answer: string;
  knowledgeHits?: import("../rag/types").RetrievalResult[];
  /** 追加后的完整消息序列（含 assistant/tool 消息），调用方负责写入会话存储 */
  messages: ChatMessage[];
  steps: AgentStep[];
  /** 结束原因：completed=模型给出最终答案；max_steps/timeout/error=异常终止 */
  finishReason: "completed" | "max_steps" | "timeout" | "error";
  usage: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    llmCalls: number;
    toolCalls: number;
  };
};

/** 流式事件：前端 SSE 直接消费这些事件渲染打字机与工具状态。 */
export type AgentEvent =
  | { type: "step_start"; step: number }
  | { type: "text_delta"; delta: string }
  | { type: "tool_call_start"; step: number; toolName: string; callId: string }
  | {
      type: "tool_call_end";
      step: number;
      toolName: string;
      callId: string;
      ok: boolean;
      durationMs: number;
    }
  | { type: "done"; result: AgentRunResult }
  | { type: "error"; error: Error };

/** run/runStream 公共参数。 */
export type AgentRunOptions = {
  /** 初始消息（system + 压缩后的历史 + 当前 user 输入），由 chat-service 组装 */
  messages: ChatMessage[];
  /** 覆盖默认最大步数（缺省读 env.AGENT_MAX_STEPS） */
  maxSteps?: number;
  /** 覆盖默认整体超时（缺省读 env.AGENT_TIMEOUT_MS） */
  timeoutMs?: number;
  /** 外部中止（用户关闭页面/请求被取消） */
  signal?: AbortSignal;
  /** 由服务端决定本轮允许读取的资料，未指定时只查公开店规。 */
  knowledgeSource?: string;
};
