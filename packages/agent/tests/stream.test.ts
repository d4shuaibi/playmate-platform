import { afterEach, describe, expect, it, vi } from "vitest";
import {
  collectStreamResult,
  parseEventStream,
  toChatStreamEvents,
  ToolCallAccumulator
} from "../src/llm/stream";
import { DeepSeekProvider } from "../src/llm/deepseek.provider";
import { AgentRuntime } from "../src/runtime/agent-loop";
import { ToolRegistry } from "../src/tools/registry";

const encoder = new TextEncoder();
const llm = new DeepSeekProvider({
  apiKey: "fake",
  model: "deepseek-v4-pro",
  baseUrl: "https://model.invalid"
});
const options = { messages: [{ role: "user" as const, content: "你好" }] };
const context = { userId: "u", sessionId: "s", callId: "c", role: "user" as const };
const runtime = new AgentRuntime({
  llm,
  tools: new ToolRegistry(),
  env: { timeoutMs: 1000, maxSteps: 2, historyLimit: 0 }
});

async function collect<T>(stream: AsyncIterable<T>) {
  const events: T[] = [];
  for await (const event of stream) events.push(event);
  return events;
}
function data(value: unknown) {
  return "data: " + JSON.stringify(value) + "\n\n";
}
function frame(content: string, finish_reason: string | null = null) {
  return data({ choices: [{ delta: { content }, finish_reason }] });
}
afterEach(() => vi.unstubAllGlobals());

describe("字节 → SSE", () => {
  it("逐字节拆分中文和 CRLF，忽略心跳，合并多行并收尾", async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const byte of encoder.encode(
          ": ping\r\n\r\nevent: test\r\ndata:  你\r\ndata: 好\r\n\r\ndata: a\r\rdata: 最后一行"
        ))
          controller.enqueue(Uint8Array.of(byte));
        controller.close();
      }
    });
    expect(await collect(parseEventStream(body))).toEqual([
      { event: "test", data: " 你\n好" },
      { data: "a" },
      { data: "最后一行" }
    ]);
    expect(body.locked).toBe(false);
  });
  it("取消时唤醒 pending read 并释放锁", async () => {
    const cancel = vi.fn(),
      controller = new AbortController();
    const body = new ReadableStream<Uint8Array>({ cancel });
    const pending = parseEventStream(body, controller.signal).next();
    controller.abort(new Error("停止"));
    await expect(pending).rejects.toThrow("停止");
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(body.locked).toBe(false);
  });
});

describe("SSE → 模型事件", () => {
  it("交错调用按 index 合并，不能把相邻工具的参数拼在一起", () => {
    const calls = new ToolCallAccumulator();
    for (const index of [1, 0])
      calls.push({ index, id: "c" + index, function: { name: "lookup", arguments: '{"n":' } });
    for (const index of [0, 1]) calls.push({ index, function: { arguments: index + "}" } });
    expect(calls.build().map((c) => c.function.arguments)).toEqual(['{"n":0}', '{"n":1}']);
  });
  it("单个网络包包含文字、结束原因、独立用量和 DONE", async () => {
    const response = new Response(
      frame("你") +
        frame("好", "stop") +
        data({ choices: [], usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 } }) +
        "data: [DONE]\n\n"
    );
    const http = vi.fn().mockResolvedValue(response);
    vi.stubGlobal("fetch", http);
    const stream = llm.chatStream(options);
    expect(http).not.toHaveBeenCalled();
    expect(await collectStreamResult(stream)).toEqual({
      text: "你好",
      finishReason: "stop",
      toolCalls: [],
      usage: { promptTokens: 1, completionTokens: 2, totalTokens: 3 }
    });
    expect(JSON.parse(http.mock.calls[0][1].body)).toMatchObject({
      stream: true,
      stream_options: { include_usage: true },
      thinking: { type: "disabled" }
    });
  });
  it.each([
    frame("回答", "stop"),
    "data: {invalid}\n\n",
    "data: [DONE]\n\n",
    frame("", "tool_calls") + "data: [DONE]\n\n"
  ])("拒绝残缺的流 %#", async (raw) => {
    await expect(
      collectStreamResult(toChatStreamEvents(parseEventStream(new Response(raw).body!)))
    ).rejects.toThrow();
  });
  it("HTTP 错误保留状态，不泄漏原文", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("secret", { status: 429 })));
    await expect(collectStreamResult(llm.chatStream(options))).rejects.toMatchObject({
      status: 429,
      message: "deepseek HTTP 429"
    });
  });
});

describe("流式 Agent 生命周期", () => {
  it("连接仍开放就能收到首字，外层 break 一路取消到底层读取器", async () => {
    const cancel = vi.fn();
    const body = new ReadableStream({
      start(c) {
        c.enqueue(encoder.encode(frame("你")));
      },
      cancel
    });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(body)));
    const received = [];
    for await (const e of runtime.runStream(options, context)) {
      received.push(e);
      if (e.type === "text_delta") break;
    }
    expect(received).toEqual([
      { type: "step_start", step: 1 },
      { type: "text_delta", delta: "你" }
    ]);
    expect(cancel).toHaveBeenCalledOnce();
    expect(body.locked).toBe(false);
  });
  it("超时后终止悬挂的流", async () => {
    const cancel = vi.fn();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(new ReadableStream({ cancel }))));
    const events = await collect(runtime.runStream({ ...options, timeoutMs: 30 }, context));
    expect(events.at(-1)).toMatchObject({ type: "error", error: { name: "TimeoutError" } });
    expect(cancel).toHaveBeenCalledOnce();
  });
  it("断线只报错，不重放已展示的文字", async () => {
    const http = vi.fn().mockResolvedValue(new Response(frame("部分")));
    vi.stubGlobal("fetch", http);
    const events = await collect(runtime.runStream(options, context));
    expect(events.map((e) => e.type)).toEqual(["step_start", "text_delta", "error"]);
    expect(http).toHaveBeenCalledOnce();
  });
});

describe("模型提前结束", () => {
  it.each(["length", "content_filter", "insufficient_system_resource", "other"])(
    "保留 %s 和实际用量，不自动重试",
    async (reason) => {
      const raw =
        frame("部分回答", reason) +
        data({
          choices: [],
          usage: { prompt_tokens: 36, completion_tokens: 512, total_tokens: 548 }
        }) +
        "data: [DONE]\n\n";
      const http = vi.fn().mockResolvedValue(new Response(raw));
      vi.stubGlobal("fetch", http);
      const events = await collect(runtime.runStream(options, context));
      expect(events.map((e) => e.type)).toEqual(["step_start", "text_delta", "error"]);
      expect(events.at(-1)).toMatchObject({
        error: {
          message: expect.stringContaining("finish_reason=" + reason + "，本轮输出 512 Token")
        }
      });
      expect(http).toHaveBeenCalledOnce();
    }
  );
  it("截断的工具片段不执行，也不掩盖 length", async () => {
    const delta = { tool_calls: [{ index: 0, function: { arguments: "{" } }] };
    const raw = data({ choices: [{ delta, finish_reason: "length" }] }) + "data: [DONE]\n\n";
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(raw)));
    const events = await collect(runtime.runStream(options, context));
    expect(events.map((e) => e.type)).toEqual(["step_start", "error"]);
    expect(events.at(-1)).toMatchObject({
      error: { message: expect.stringContaining("finish_reason=length") }
    });
  });
  it("非流式也不能把截断的回答存为已完成", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          Response.json({ choices: [{ message: { content: "部分" }, finish_reason: "length" }] })
        )
    );
    expect(await runtime.run(options, context)).toMatchObject({
      finishReason: "error",
      messages: options.messages,
      answer: expect.stringContaining("finish_reason=length")
    });
  });
});
