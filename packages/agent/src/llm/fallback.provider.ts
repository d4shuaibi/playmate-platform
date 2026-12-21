import type {
  ChatCompletionResult,
  ChatRequestOptions,
  ChatStreamEvent,
  LLMProvider,
  StructuredRequestOptions
} from "./types";

/**
 * 模型降级 Provider（第7周：模型降级）。
 * 主模型（Qwen）异常时自动切换到备用模型（DeepSeek），保证客服可用性。
 * 特性：失败计数 + 熔断（一段时间内主模型持续失败则直接走备用，避免每次先失败一次）。
 */
export class FallbackLLMProvider implements LLMProvider {
  readonly name = "fallback";

  constructor(
    /** 主 provider（Qwen） */
    private readonly primary: LLMProvider,
    /** 备用 provider（DeepSeek） */
    private readonly secondary: LLMProvider,
    private readonly options?: {
      /** 连续失败多少次后进入熔断，默认 3 */
      failureThreshold?: number;
      /** 熔断持续时间（毫秒），到期后放行一次主模型探测，默认 60_000 */
      cooldownMs?: number;
    }
  ) {}

  /** 对外暴露当前生效模型名（用于成本统计/评测报告）。 */
  get model(): string {
    throw new Error("Not implemented: FallbackLLMProvider.model");
  }

  /**
   * 非流式调用：优先主模型，可重试错误（超时/429/5xx/网络错误）落到备用模型。
   * 实现步骤：
   * 1. 熔断中 → 直接用 secondary。
   * 2. primary.chat 成功 → 清零失败计数并返回。
   * 3. 失败 → 记录失败计数（达到阈值打开熔断并记录开启时间），用 secondary.chat 重试。
   * 4. 备用也失败 → 抛出聚合错误（两个 cause 都保留，便于排查）。
   */
  async chat(options: ChatRequestOptions): Promise<ChatCompletionResult> {
    throw new Error("Not implemented: FallbackLLMProvider.chat", { cause: options });
  }

  /** 流式调用：在首个事件产出前可以安全降级；一旦已向下游吐字，禁止切换模型（避免拼接口答）。 */
  async *chatStream(options: ChatRequestOptions): AsyncIterable<ChatStreamEvent> {
    // 骨架占位：以 error 事件终止流，待实现后替换为真实 SSE 事件序列。
    yield { type: "error", error: new Error("Not implemented: FallbackLLMProvider.chatStream") };
    options.signal?.throwIfAborted();
  }

  /** 结构化输出：同 chat 的降级策略。 */
  async generateStructured<T>(options: StructuredRequestOptions<T>): Promise<T> {
    throw new Error("Not implemented: FallbackLLMProvider.generateStructured", { cause: options });
  }
}
