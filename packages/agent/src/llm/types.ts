import type { z } from "zod";

/**
 * LLM 统一抽象层（第1周）。
 * 目标：手写 OpenAI 兼容协议的调用，不依赖任何 Agent 框架，
 * 彻底理解 messages / tool_calls / tool_results 的往返结构。
 * Qwen 与 DeepSeek 均提供 OpenAI 兼容端点，因此共用本接口。
 */

/** 对话角色：system 注入业务规则，user 为用户输入，assistant 为模型输出，tool 为工具执行结果。 */
export type ChatRole = "system" | "user" | "assistant" | "tool";

/** 文本或多模态内容块（第5周图片理解会用到 image_url）。 */
export type ChatContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };

/** 一条对话消息。tool 消息必须携带 tool_call_id 与对应 tool_calls 关联。 */
export type ChatMessage = {
  role: ChatRole;
  /** 纯文本场景直接给字符串；多模态场景给内容块数组 */
  content: string | ChatContentPart[];
  /** role=assistant 且模型要求调用工具时存在（OpenAI tool_calls 原样结构） */
  tool_calls?: ToolCall[];
  /** role=tool 时必填：声明本条结果属于哪一次工具调用 */
  tool_call_id?: string;
  /** role=tool 时建议填写：对应工具名，便于排查与日志 */
  name?: string;
};

/** 模型返回的单次工具调用（arguments 是 JSON 字符串，需要自行 parse + Zod 校验）。 */
export type ToolCall = {
  id: string;
  type: "function";
  function: {
    name: string;
    /** JSON 字符串，例如 "{\"keyword\":\"王者荣耀\"}"；可能不完整/非法，必须容错 */
    arguments: string;
  };
};

/** 提供给模型的工具描述（由 tools/registry 从 ToolDefinition 转换而来）。 */
export type LLMToolSpec = {
  type: "function";
  function: {
    name: string;
    description: string;
    /** JSON Schema 对象（由 Zod schema 转换） */
    parameters: Record<string, unknown>;
  };
};

/** 非流式调用的统一返回。 */
export type ChatCompletionResult = {
  /** 模型最终文本（可能为空字符串：表示模型只想调工具） */
  text: string;
  /** 模型请求的工具调用列表；为空数组表示本轮对话结束 */
  toolCalls: ToolCall[];
  /** stop=正常结束；length=被 max_tokens 截断；tool_calls=等待工具结果 */
  finishReason: string;
  /** token 用量（成本统计与 Langfuse 上报依赖） */
  usage?: TokenUsage;
};

export type TokenUsage = {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
};

/** 后续分片通常只有 arguments，所以 function 内部的字段也允许缺省。 */
export type ToolCallDelta = {
  index: number;
  id?: string;
  type?: "function";
  function?: Partial<ToolCall["function"]>;
};

/** 流式输出事件（第1周 SSE）：content_delta 逐步拼文本，tool_calls 需要按 index 聚合分片。 */
export type ChatStreamEvent =
  | { type: "content_delta"; delta: string }
  | { type: "tool_call_delta"; toolCall: ToolCallDelta }
  | { type: "done"; result: ChatCompletionResult }
  | { type: "error"; error: Error };

/** 调用参数。 */
export type ChatRequestOptions = {
  /** 完整 messages（含 system / 历史 / tool 结果），由 Agent Runtime 维护 */
  messages: ChatMessage[];
  /** 本轮可用工具；不传则纯对话 */
  tools?: LLMToolSpec[];
  /** auto=模型自行决定；none=禁止工具调用（结构化输出/总结场景用） */
  toolChoice?: "auto" | "none";
  temperature?: number;
  maxTokens?: number;
  /** 中止信号：Agent 超时/用户取消时透传给 fetch */
  signal?: AbortSignal;
};

/** 结构化输出参数（Zod 校验）：用于意图分类、偏好抽取、评测打分等。 */
export type StructuredRequestOptions<T> = ChatRequestOptions & {
  /** 目标结构；模型输出必须能被该 schema 解析，否则触发重试/降级 */
  schema: z.ZodType<T>;
  /** 结构名称（用于 prompt 与 JSON Schema title） */
  schemaName: string;
};

/** 所有 LLM Provider 必须实现的接口。 */
export interface LLMProvider {
  /** provider 标识：qwen / deepseek，用于日志、评测报告、降级 */
  readonly name: string;
  /** 当前使用的模型名（成本计算按模型区分） */
  readonly model: string;
  /** 非流式对话：返回完整文本与 tool_calls */
  chat(options: ChatRequestOptions): Promise<ChatCompletionResult>;
  /** 流式对话：异步迭代事件；内部处理 SSE 解析与 tool_call 分片聚合 */
  chatStream(options: ChatRequestOptions): AsyncIterable<ChatStreamEvent>;
  /** 结构化输出：返回通过 Zod 校验的对象 */
  generateStructured<T>(options: StructuredRequestOptions<T>): Promise<T>;
}

/** LLM 调用异常：保留 HTTP 状态码用于重试决策（429/5xx 可重试，4xx 业务错误不重试）。 */
export class LLMRequestError extends Error {
  constructor(
    message: string,
    readonly provider: string,
    readonly status?: number,
    options?: { cause?: unknown }
  ) {
    super(message, options);
    this.name = "LLMRequestError";
  }
}
