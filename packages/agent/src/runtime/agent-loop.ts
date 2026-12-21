import type { AgentEnv } from "../config/env";
import type { ChatMessage, ChatRequestOptions, LLMProvider, ToolCall } from "../llm/types";
import type { ToolRegistry } from "../tools/registry";
import type { ToolContext } from "../tools/types";
import type { AgentStep, AgentEvent, AgentRunOptions, AgentRunResult } from "./types";
import { TimeoutError, withTimeout } from "./timeout";
import { withRetry } from "./retry";
import { MaxStepsExceededError } from "./errors";

type RunState = Pick<AgentRunResult, "messages" | "steps" | "usage">;
type RunContext = ToolContext & { signal: AbortSignal };
const elapsed = (start: number) => Math.round(performance.now() - start);

/** 每轮用完整消息历史请求模型，直到模型回答或耗尽步数。 */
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
   * 一次 run 独占一份状态，同一个 Runtime 可以同时服务多个会话。
   * 调用方已经组装了 system、历史和本次提问，这里只负责追加新消息。
   */
  async run(options: AgentRunOptions, context: ToolContext): Promise<AgentRunResult> {
    const { maxSteps, timeoutMs } = this.deps.env;
    const state: RunState = {
      messages: [...options.messages],
      steps: [],
      usage: { llmCalls: 0, toolCalls: 0, promptTokens: 0, completionTokens: 0, totalTokens: 0 }
    };
    const signals = [options.signal, context.signal].filter(
      (s): s is AbortSignal => s !== undefined
    );
    const outer = AbortSignal.any(signals);

    // 整次运行共用一个截止时间。异常时仍返回已完成的步骤，方便追踪和恢复会话。
    try {
      const answer = await withTimeout(
        (signal) => this.loop(state, { ...context, signal }, options.maxSteps ?? maxSteps),
        options.timeoutMs ?? timeoutMs,
        outer
      );
      return { ...state, finishReason: "completed", answer };
    } catch (error) {
      if (outer.aborted) return { ...state, finishReason: "error", answer: "本次对话已取消。" };
      if (error instanceof MaxStepsExceededError)
        return {
          ...state,
          finishReason: "max_steps",
          answer: "暂时无法完成本次请求，请缩小问题范围或联系人工客服。"
        };
      if (error instanceof TimeoutError)
        return {
          ...state,
          finishReason: "timeout",
          answer: "处理超时，请先核实办理进度或联系人工客服。"
        };
      return {
        ...state,
        finishReason: "error",
        answer: "服务暂时不可用，请稍后再试或联系人工客服。"
      };
    }
  }

  /** 核心循环只做一次判断：模型已经给出答案，还是需要先执行工具？ */
  private async loop(state: RunState, context: RunContext, maxSteps: number): Promise<string> {
    const { messages, steps, usage } = state;
    const tools = this.deps.tools.toLLMToolSpecs(context.role);

    for (let step = 1; step <= maxSteps; step++) {
      const { reply, trace } = await this.requestStep(
        step,
        {
          messages: [...messages],
          tools: tools.length ? tools : undefined,
          signal: context.signal
        },
        usage
      );
      context.signal.throwIfAborted();
      steps.push(trace);

      if (!reply.toolCalls.length) {
        messages.push({ role: "assistant", content: reply.text });
        return reply.text;
      }

      // 整组写入历史。若中途取消，trace 仍能显示已执行的工具，
      // 下一次对话却不会带上缺少配对结果的 tool_calls。
      const results = await this.executeTools(reply.toolCalls, context, trace, usage);
      context.signal.throwIfAborted();
      messages.push(
        { role: "assistant", content: reply.text, tool_calls: reply.toolCalls },
        ...results
      );
    }
    throw new MaxStepsExceededError(steps.length);
  }

  /** 一步可以包含多次网络尝试。只重试模型请求，避免重放已经执行的业务操作。 */
  private async requestStep(step: number, request: ChatRequestOptions, usage: RunState["usage"]) {
    const started = performance.now();
    const reply = await withRetry(
      () => {
        usage.llmCalls++;
        return this.deps.llm.chat(request);
      },
      { signal: request.signal }
    );
    request.signal?.throwIfAborted();

    if (reply.usage) {
      usage.promptTokens += reply.usage.promptTokens;
      usage.completionTokens += reply.usage.completionTokens;
      usage.totalTokens += reply.usage.totalTokens;
    }
    const trace: AgentStep = {
      step,
      assistantText: reply.text,
      toolCalls: [],
      llmDurationMs: elapsed(started)
    };
    return { reply, trace };
  }

  /** 按模型给出的顺序执行。即使同名工具调用多次，也能通过 call.id 匹配各自的结果。 */
  private async executeTools(
    calls: ToolCall[],
    context: RunContext,
    trace: AgentStep,
    usage: RunState["usage"]
  ) {
    const results: ChatMessage[] = [];
    for (const call of calls) {
      context.signal.throwIfAborted();
      const started = performance.now();
      usage.toolCalls++;
      const { name, arguments: args } = call.function;
      const result = await this.deps.tools.execute({ id: call.id, name, arguments: args }, context);
      // 底层可能在取消后才返回。此时不能再修改已经交还调用方的 trace。
      context.signal.throwIfAborted();
      trace.toolCalls.push({ step: trace.step, call, result, durationMs: elapsed(started) });

      // 注册表把工具错误转为可读的失败结果，模型可以据此纠正参数。
      // 只回传 content，卡片数据 data 留在 trace 中供业务层读取。
      results.push({ role: "tool", tool_call_id: call.id, name, content: result.content });
    }
    return results;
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
