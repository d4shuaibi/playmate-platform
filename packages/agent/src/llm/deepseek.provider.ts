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
 * DeepSeek Provider（第1周实现，第6周用于 Qwen 对照评测，第7周作为降级备用模型）。
 * 与 Qwen 同为 OpenAI 兼容协议，字段映射保持一致；
 * 注意 DeepSeek 的 function calling / response_format 支持范围与 Qwen 有差异，需要按文档降级处理。
 */
export class DeepSeekProvider implements LLMProvider {
  readonly name = "deepseek";
  readonly model: string;

  private readonly apiKey: string;
  private readonly baseUrl: string;

  constructor(env: AgentEnv["deepseek"]) {
    this.apiKey = env.apiKey;
    this.baseUrl = env.baseUrl;
    this.model = env.model;
  }

  /**
   * 非流式对话。实现同 QwenProvider.chat：
   * 组装 OpenAI 兼容请求 → 发送 → 错误包装 → choices/usage 映射。
   * 差异点：DeepSeek 的 tool_calls 字段结构相同，但流式分片字段需要实测确认。
   */
  async chat(options: ChatRequestOptions): Promise<ChatCompletionResult> {
    return completeChat(this.name, this.apiKey, this.baseUrl, this.model, options);
  }

  /** 流式对话：复用 llm/stream.ts 的 SSE 解析与 tool_call 分片聚合逻辑。 */
  async *chatStream(options: ChatRequestOptions): AsyncIterable<ChatStreamEvent> {
    // 骨架占位：以 error 事件终止流，待实现后替换为真实 SSE 事件序列。
    yield { type: "error", error: new Error("Not implemented: DeepSeekProvider.chatStream") };
    options.signal?.throwIfAborted();
  }

  /** 结构化输出：DeepSeek 支持 response_format=json_object，仍需 Zod 二次校验。 */
  async generateStructured<T>(options: StructuredRequestOptions<T>): Promise<T> {
    throw new Error("Not implemented: DeepSeekProvider.generateStructured", { cause: options });
  }
}
