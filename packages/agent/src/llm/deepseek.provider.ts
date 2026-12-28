import { completeChat, streamChat } from "./complete-chat";
import type { AgentEnv } from "../config/env";
import type {
  ChatCompletionResult,
  ChatRequestOptions,
  ChatStreamEvent,
  LLMProvider,
  StructuredRequestOptions
} from "./types";

/** 商品咨询使用 DeepSeek 的 OpenAI 兼容接口。 */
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
  chatStream(options: ChatRequestOptions): AsyncIterable<ChatStreamEvent> {
    return streamChat(this.name, this.apiKey, this.baseUrl, this.model, options);
  }

  /** 结构化输出：DeepSeek 支持 response_format=json_object，仍需 Zod 二次校验。 */
  async generateStructured<T>(options: StructuredRequestOptions<T>): Promise<T> {
    throw new Error("Not implemented: DeepSeekProvider.generateStructured", { cause: options });
  }
}
