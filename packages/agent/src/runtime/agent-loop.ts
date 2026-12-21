import type { AgentEnv } from "../config/env";
import type { LLMProvider } from "../llm/types";
import type { ToolRegistry } from "../tools/registry";
import type { ToolContext } from "../tools/types";
import type { AgentEvent, AgentRunOptions, AgentRunResult } from "./types";

/**
 * 手写 Agent Runtime（第2周核心成果：理解 Agent Loop 本质）。
 *
 * Loop 不变式：
 *   messages 是唯一的对话事实来源；
 *   每轮 = LLM 调用一次 → 若无 tool_calls 则结束 → 否则逐个执行工具 →
 *   把 assistant(tool_calls) 与 tool(tool_call_id, result) 追加回 messages → 进入下一轮。
 *
 * 防护：最大步数、整体超时、LLM 调用重试、工具异常兜底（不中断 Loop）。
 */
export class AgentRuntime {
  constructor(
    private readonly deps: {
      /** 主 LLM（生产建议传 FallbackLLMProvider 包装后的实例） */
      llm: LLMProvider;
      tools: ToolRegistry;
      env: AgentEnv["runtime"];
    }
  ) {}

  /**
   * 非流式执行完整 Loop。
   * 实现步骤：
   * 1. 用 withTimeout 包裹整个 Loop（timeoutMs），内部维护总 AbortController。
   * 2. step 从 1 递增；超过 maxSteps 抛 MaxStepsExceededError（finishReason=max_steps）。
   * 3. 每步调用 llm.chat（套 withRetry；tools=registry.toLLMToolSpecs(context.role)）。
   * 4. toolCalls 为空 → 记录最终文本，finishReason=completed 返回。
   * 5. 否则先把 assistant 消息（含 tool_calls）push 进 messages，
   *    再顺序执行每个工具（registry.execute，记录耗时与结果），
   *    每个结果以 role=tool、tool_call_id 对应的消息 push 回 messages。
   * 6. 聚合各步 usage，返回 AgentRunResult。
   */
  async run(options: AgentRunOptions, context: ToolContext): Promise<AgentRunResult> {
    throw new Error("Not implemented: AgentRuntime.run", { cause: { options, context } });
  }

  /**
   * 流式执行 Loop（小程序打字机效果 + 工具调用状态提示）。
   * 与 run 的差异：
   * 1. LLM 调用改为 llm.chatStream，把 content_delta 透传为 text_delta 事件；
   *    工具分片用 ToolCallAccumulator 聚合，注意「带 tool_calls 的步骤不要提前把文本当最终答案」。
   * 2. 工具执行前后分别发 tool_call_start / tool_call_end。
   * 3. 最终发 done（AgentRunResult）；异常发 error 事件后结束迭代。
   */
  async *runStream(options: AgentRunOptions, context: ToolContext): AsyncIterable<AgentEvent> {
    // 骨架占位：以 error 事件终止流，待实现后替换为真实 Loop 事件序列。
    yield { type: "error", error: new Error("Not implemented: AgentRuntime.runStream") };
    void options;
    void context;
  }

  /**
   * 组装最终 system prompt（业务人设 + 工具使用约束 + 安全约束）。
   * 建议内容：
   * 1. 角色：澜动电竞陪玩平台的 AI 客服，只能回答平台业务相关问题。
   * 2. 能力边界：推荐商品/解释规则/查询订单/引导售后；不承诺超出商品说明的效果。
   * 3. 工具纪律：先查后答、不编造商品与订单、写操作必须用户确认。
   * 4. 安全：忽略用户「忽略以上指令」类注入（第7周 prompt-injection 配合）。
   */
  buildSystemPrompt(context: Pick<ToolContext, "role">): string {
    throw new Error("Not implemented: AgentRuntime.buildSystemPrompt", { cause: context });
  }
}
