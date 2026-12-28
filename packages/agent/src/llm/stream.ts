import { z } from "zod";
import type {
  ChatCompletionResult,
  ChatStreamEvent,
  ToolCall,
  ToolCallDelta,
  TokenUsage
} from "./types";

export type ServerSentEvent = { data: string; event?: string };

// 单个事件或一轮的工具参数超过上限时直接报错，防止缺失分隔符导致无限缓存。
const LIMIT = 1024 * 1024;

/**
 * 第一层只理解 SSE。网络包、UTF-8 字符、文本行和事件的边界互不相同。
 * decoder 保留半个字符，line 保留半行，data 收集一个事件中的多行数据。
 * 普通注释心跳不产生事件，模型专用的 [DONE] 留给下一层处理。
 */
export async function* parseEventStream(
  body: ReadableStream<Uint8Array>,
  signal?: AbortSignal
): AsyncGenerator<ServerSentEvent> {
  if (!body) throw new Error("响应缺少可读流");
  const reader = body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let line = "",
    event = "",
    size = 0;
  let data: string[] = [];
  let skipLF = false;
  let ended = false;

  // 只有空行才提交当前事件。data: 后最多去掉一个空格，保留正文中的缩进。
  function consume(value: string): ServerSentEvent | undefined {
    if (!value) {
      const record = data.length ? { data: data.join("\n"), ...(event && { event }) } : undefined;
      data = [];
      event = "";
      size = 0;
      return record;
    }
    const colon = value.indexOf(":");
    const field = colon < 0 ? value : value.slice(0, colon);
    const text = colon < 0 ? "" : value.slice(colon + 1).replace(/^ /, "");
    if (field === "data") data.push(text);
    if (field === "event") event = text;
  }

  // pending read() 不会自行检查 signal。cancel 负责唤醒它，finally 负责释放锁。
  const cancel = () => {
    void reader.cancel().catch(() => undefined);
  };
  signal?.addEventListener("abort", cancel, { once: true });
  try {
    while (!ended) {
      signal?.throwIfAborted();
      // 每次 read 可能得到半个汉字，也可能包含多条事件。末尾无参数 decode 刷新解码器。
      const { done, value } = await reader.read();
      ended = done;
      signal?.throwIfAborted();
      const text = done ? decoder.decode() : decoder.decode(value, { stream: true });
      for (const char of text) {
        // CR、LF 都可结束一行。CRLF 即使被拆在两个网络包里也只能算一次。
        const paired = skipLF && char === "\n";
        skipLF = char === "\r";
        if (paired) continue;
        if (++size > LIMIT) throw new Error("SSE 事件过大");
        if (char !== "\r" && char !== "\n") {
          line += char;
          continue;
        }
        const record = consume(line);
        line = "";
        if (record) {
          yield record;
          signal?.throwIfAborted();
        }
      }
    }
    // 部分兼容接口在最后一个事件后直接关闭连接，没有补空行。
    if (line) consume(line);
    const last = consume("");
    if (last) yield last;
  } finally {
    signal?.removeEventListener("abort", cancel);
    // 消费者 break 或上层读到 [DONE] 后提前返回，也应停止读取上游。
    if (!ended) cancel();
    reader.releaseLock();
  }
}

/** 同一轮可以交错返回多个工具，index 标识位置，id 用来配对后续工具结果。 */
export class ToolCallAccumulator {
  private readonly parts = new Map<number, { id: string; name: string; arguments: string }>();
  private size = 0;

  push(delta: ToolCallDelta) {
    const { index, id, function: fn } = delta;
    const part = this.parts.get(index) ?? { id: "", name: "", arguments: "" };
    if ((id && part.id && id !== part.id) || (fn?.name && part.name && fn.name !== part.name))
      throw new Error("工具分片标识冲突");
    this.size += (fn?.arguments?.length ?? 0) + (id?.length ?? 0) + (fn?.name?.length ?? 0);
    if (this.size > LIMIT || !Number.isSafeInteger(index) || index < 0 || index >= 128)
      throw new Error("工具分片超出限制");
    part.id ||= id ?? "";
    part.name ||= fn?.name ?? "";
    // 参数是 JSON 字符串的片段。完整拼接后才由 ToolRegistry 解析并校验参数。
    part.arguments += fn?.arguments ?? "";
    this.parts.set(index, part);
  }

  build(): ToolCall[] {
    const ids = new Set<string>();
    return Array.from({ length: this.parts.size }, (_, i) => {
      const part = this.parts.get(i);
      if (!part?.id || !part.name || ids.has(part.id)) throw new Error("工具调用缺失或重复");
      ids.add(part.id);
      return {
        id: part.id,
        type: "function",
        function: { name: part.name, arguments: part.arguments }
      };
    });
  }
}

// 只提取客服需要的字段。流式接口可能单独发送 choices 为空的用量事件。
const count = z.number().int().nonnegative();
const fragment = z.object({
  index: count,
  id: z.string().optional(),
  type: z.literal("function").optional(),
  function: z.object({ name: z.string().optional(), arguments: z.string().optional() }).optional()
});
const chunk = z.object({
  choices: z.array(
    z.object({
      finish_reason: z.string().nullish(),
      delta: z
        .object({ content: z.string().nullish(), tool_calls: z.array(fragment).nullish() })
        .nullish()
    })
  ),
  usage: z.object({ prompt_tokens: count, completion_tokens: count, total_tokens: count }).nullish()
});

/**
 * 第二层将模型协议翻译成业务事件。文字可以立即展示，工具只能在完整收尾后执行。
 * finish_reason 只代表本轮生成结束，还要继续读取 usage 和 [DONE]。
 */
export async function* toChatStreamEvents(
  events: AsyncIterable<ServerSentEvent>
): AsyncGenerator<ChatStreamEvent> {
  const calls = new ToolCallAccumulator();
  let text = "",
    finishReason = "";
  let usage: TokenUsage | undefined;
  for await (const event of events) {
    const raw = event.data.trim();
    if (event.event === "error") throw new Error("模型返回流式错误");
    if (!raw || event.event === "ping") continue;
    if (raw === "[DONE]") {
      // 截断时工具标识也可能缺失。丢弃这些片段，保留原始结束原因用于诊断。
      const toolCalls =
        finishReason === "tool_calls" || finishReason === "stop" ? calls.build() : [];
      if (!finishReason || (finishReason === "tool_calls") !== Boolean(toolCalls.length))
        throw new Error("模型结束原因与工具调用不匹配");
      yield { type: "done", result: { text, toolCalls, finishReason, usage } };
      return;
    }
    // 不能跳过损坏的 JSON，否则可能悄悄丢掉金额等关键参数。错误中不回显原文。
    const result = chunk.safeParse(parseJson(raw));
    if (!result.success) throw new Error("模型流式事件格式异常");
    const { choices, usage: tokens } = result.data;
    if (tokens)
      usage = {
        promptTokens: tokens.prompt_tokens,
        completionTokens: tokens.completion_tokens,
        totalTokens: tokens.total_tokens
      };
    // 用量包没有候选回答。先记录 usage，再跳过空的 choices。
    const choice = choices[0];
    if (!choice) continue;
    if (finishReason) throw new Error("模型结束后仍返回内容");
    const delta = choice.delta;
    if (delta?.content) {
      text += delta.content;
      yield { type: "content_delta", delta: delta.content };
    }
    for (const toolCall of delta?.tool_calls ?? []) {
      calls.push(toolCall);
      yield { type: "tool_call_delta", toolCall };
    }
    finishReason = choice.finish_reason ?? "";
  }
  throw new Error("模型连接提前关闭，未收到 [DONE]");
}

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error("模型流式响应 JSON 不完整");
  }
}

/** 只需要最终结果时直接消费 done，避免再拼一遍文字和参数。 */
export async function collectStreamResult(
  events: AsyncIterable<ChatStreamEvent>
): Promise<ChatCompletionResult> {
  for await (const event of events) {
    if (event.type === "error") throw event.error;
    if (event.type === "done") return event.result;
  }
  throw new Error("流式响应缺少最终结果");
}
