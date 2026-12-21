import { completeChat } from "./complete-chat";
import type { AgentEnv } from "../config/env";
import type {
  ChatCompletionResult,
  ChatRequestOptions,
  ChatStreamEvent,
  LLMProvider,
  StructuredRequestOptions
} from "./types";

/**
 * Qwen Provider（第1周，主力模型）。
 * 通过 DashScope 的 OpenAI 兼容端点手动发起 HTTP 请求（fetch），不经过 Agent 框架。
 * 文档：https://help.aliyun.com/zh/model-studio/developer-reference/use-qwen-by-calling-api
 */
export class QwenProvider implements LLMProvider {
  readonly name = "qwen";
  readonly model: string;

  /** API Key（只保存在服务端，禁止进入任何前端产物/日志） */
  private readonly apiKey: string;
  /** OpenAI 兼容 baseUrl，例如 https://dashscope.aliyuncs.com/compatible-mode/v1 */
  private readonly baseUrl: string;

  constructor(env: AgentEnv["qwen"]) {
    this.apiKey = env.apiKey;
    this.baseUrl = env.baseUrl;
    this.model = env.model;
  }

  /**
   * 非流式对话。
   * 实现步骤：
   * 1. 校验 apiKey 非空（为空抛出 LLMRequestError，提示配置 QWEN_API_KEY）。
   * 2. POST `${baseUrl}/chat/completions`，Header 携带 `Authorization: Bearer <apiKey>`。
   * 3. Body 映射：messages / model / tools / tool_choice / temperature / max_tokens。
   * 4. 非 2xx：读取响应文本包装为 LLMRequestError（含 status），注意脱敏。
   * 5. 解析 choices[0].message：content → text，tool_calls → toolCalls；usage 做字段名转换（snake_case → camelCase）。
   */
  async chat(options: ChatRequestOptions): Promise<ChatCompletionResult> {
    return completeChat(this.name, this.apiKey, this.baseUrl, this.model, options);
  }

  /**
   * 流式对话（SSE）。
   * 实现步骤：
   * 1. 请求体同 chat，额外设置 `stream: true`（需要 usage 时加 stream_options.include_usage）。
   * 2. 用 llm/stream.ts 的 SSE 解析器逐行读取 `data:` 事件，遇到 `data: [DONE]` 结束。
   * 3. 每个 chunk 解析 choices[0].delta：content → content_delta；tool_calls 分片 → tool_call_delta（带 index）。
   * 4. 迭代结束后聚合所有分片，产出完整 ChatCompletionResult 并 yield done 事件。
   * 5. AbortSignal 触发时取消 reader 并抛出中止错误。
   */
  async *chatStream(options: ChatRequestOptions): AsyncIterable<ChatStreamEvent> {
    // 骨架占位：以 error 事件终止流，待实现后替换为真实 SSE 事件序列。
    yield { type: "error", error: new Error("Not implemented: QwenProvider.chatStream") };
    options.signal?.throwIfAborted();
  }

  /**
   * 结构化输出（Zod 校验）。
   * 实现步骤：
   * 1. 优先走 llm/structured.ts 的通用实现（本类只做 provider 适配）。
   * 2. Qwen 支持 response_format=json_object 时开启；不支持则退化为 prompt 强约束 + 提取 JSON。
   * 3. 校验失败按 structured.ts 的重试策略处理。
   */
  async generateStructured<T>(options: StructuredRequestOptions<T>): Promise<T> {
    throw new Error("Not implemented: QwenProvider.generateStructured", { cause: options });
  }
}
