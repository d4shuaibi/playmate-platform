import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { QwenProvider } from "../../src/llm/qwen.provider";
import type { ChatMessage, ToolCall } from "../../src/llm/types";
import { AgentRuntime } from "../../src/runtime/agent-loop";
import { ToolRegistry } from "../../src/tools/registry";
import type { ToolContext, ToolDefinition } from "../../src/tools/types";

// 保留真实的 Runtime → QwenProvider → fetch 调用链，只替换最后的网络请求。
// 脚本中的每个响应对应一次 HTTP 尝试。测试可直接检查模型下一轮收到的消息。
function reply(text: string, ...calls: ToolCall[]) {
  return Response.json({
    choices: [
      {
        finish_reason: calls.length ? "tool_calls" : "stop",
        message: { content: text, tool_calls: calls }
      }
    ],
    usage: { prompt_tokens: 10, completion_tokens: 3, total_tokens: 13 }
  });
}

function call(id: string, args = '{"keyword":"上分"}', name = "lookup"): ToolCall {
  return { id, type: "function", function: { name, arguments: args } };
}

const context: ToolContext = {
  userId: "user-1",
  sessionId: "session-1",
  role: "user",
  callId: "root"
};
const question: ChatMessage = { role: "user", content: "有哪些上分套餐？" };
type Lookup = ToolDefinition<{ keyword: string }>;

function setup(overrides: Partial<Lookup> = {}) {
  const http = vi.fn<typeof fetch>().mockRejectedValue(new Error("未安排此请求"));
  vi.stubGlobal("fetch", http);
  const execute = vi.fn<Lookup["execute"]>(
    overrides.execute ??
      (async ({ keyword }, ctx) => ({
        ok: true,
        content: keyword + "-" + ctx.callId,
        data: { internal: "仅供卡片" }
      }))
  );
  const tools = new ToolRegistry().register({
    name: "lookup",
    description: "按关键词查商品",
    readonly: true,
    argsSchema: z.object({ keyword: z.string().min(1) }),
    ...overrides,
    execute
  });
  const llm = new QwenProvider({
    baseUrl: "https://model.invalid/v1",
    apiKey: "test-only",
    model: "qwen-test",
    vlModel: "unused",
    embeddingModel: "unused"
  });
  const runtime = new AgentRuntime({
    llm,
    tools,
    env: { timeoutMs: 5000, maxSteps: 4, historyLimit: 8 }
  });
  const request = (index: number) => JSON.parse(String(http.mock.calls[index][1]?.body));
  const run = () => runtime.run({ messages: [question] }, context);
  return { http, execute, runtime, request, run };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("AgentRuntime.run 非流式对话", () => {
  it("首轮直接回答，保留原始历史，使用非流式 HTTP 请求", async () => {
    const { runtime, http, request, execute } = setup();
    http.mockResolvedValueOnce(reply("你好"));
    const messages = [question];
    const result = await runtime.run({ messages }, context);
    expect(http).toHaveBeenCalledExactlyOnceWith(
      "https://model.invalid/v1/chat/completions",
      expect.objectContaining({ method: "POST" })
    );
    expect(request(0)).toMatchObject({
      model: "qwen-test",
      stream: false,
      messages: [question],
      tools: [{ type: "function", function: { name: "lookup" } }]
    });
    expect(result).toMatchObject({
      answer: "你好",
      finishReason: "completed",
      messages: [question, { role: "assistant", content: "你好" }]
    });
    expect(messages).toEqual([question]);
    expect(execute).not.toHaveBeenCalled();
  });

  it("同轮多次调用同名工具，按 ID 配对回写，再跨轮追问", async () => {
    const { http, request, run, execute } = setup();
    const a = call("a"),
      b = call("b"),
      c = call("c");
    http
      .mockResolvedValueOnce(reply("我先查一下", a, b))
      .mockResolvedValueOnce(reply("", c))
      .mockResolvedValueOnce(reply("查询完成"));
    const result = await run();
    const history = [
      question,
      { role: "assistant", content: "我先查一下", tool_calls: [a, b] },
      { role: "tool", name: "lookup", tool_call_id: "a", content: "上分-a" },
      { role: "tool", name: "lookup", tool_call_id: "b", content: "上分-b" }
    ];
    expect(request(1).messages).toEqual(history);
    expect(request(2).messages).toEqual([
      ...history,
      { role: "assistant", content: "", tool_calls: [c] },
      { role: "tool", name: "lookup", tool_call_id: "c", content: "上分-c" }
    ]);
    expect(result.answer).toBe("查询完成");
    expect(result.steps.map((s) => s.step)).toEqual([1, 2, 3]);
    expect(result.steps[0].toolCalls[0].result.data).toEqual({ internal: "仅供卡片" });
    expect(execute.mock.calls.map(([, ctx]) => ctx.callId)).toEqual(["a", "b", "c"]);
    expect(result.usage).toEqual({
      promptTokens: 30,
      completionTokens: 9,
      totalTokens: 39,
      llmCalls: 3,
      toolCalls: 3
    });
  });

  it("最后一步恰好回答时成功", async () => {
    const { runtime, http } = setup();
    http.mockResolvedValueOnce(reply("", call("a"))).mockResolvedValueOnce(reply("完成"));
    expect((await runtime.run({ messages: [question], maxSteps: 2 }, context)).finishReason).toBe(
      "completed"
    );
  });

  it("耗尽步数保留已有记录，不再请求模型", async () => {
    const { runtime, http } = setup();
    http.mockResolvedValueOnce(reply("", call("a"))).mockResolvedValueOnce(reply("", call("b")));
    const result = await runtime.run({ messages: [question], maxSteps: 2 }, context);
    expect(result.finishReason).toBe("max_steps");
    expect(result.steps).toHaveLength(2);
    expect(http).toHaveBeenCalledTimes(2);
    expect(result.messages.at(-1)?.tool_call_id).toBe("b");
  });

  it.each([429, 503])("HTTP %i 重试同一轮，已完成的工具不会再次执行", async (status) => {
    const { http, request, run, execute } = setup();
    http
      .mockResolvedValueOnce(reply("", call("a")))
      .mockResolvedValueOnce(new Response(null, { status }))
      .mockResolvedValueOnce(reply("成功"));
    const result = await run();
    expect(result.finishReason).toBe("completed");
    expect(request(2)).toEqual(request(1));
    expect(result.usage).toMatchObject({ llmCalls: 3, toolCalls: 1, totalTokens: 26 });
    expect(result.steps).toHaveLength(2);
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it.each([400, 401, 403, 404])("HTTP %i 直接结束，不重试也不暴露错误原文", async (status) => {
    const { http, run } = setup();
    http.mockResolvedValueOnce(new Response("private-detail", { status }));
    const result = await run();
    expect(result.finishReason).toBe("error");
    expect(result.answer).not.toContain("private-detail");
    expect(http).toHaveBeenCalledTimes(1);
  });

  it("工具抛错后模型能继续，异常详情不进入消息", async () => {
    const { run, http, request } = setup({
      execute: async () => {
        throw new Error("private-sql");
      }
    });
    http.mockResolvedValueOnce(reply("", call("a"))).mockResolvedValueOnce(reply("请稍后再试"));
    const result = await run();
    expect(result.finishReason).toBe("completed");
    expect(result.steps[0].toolCalls[0].result.ok).toBe(false);
    expect(request(1).messages.at(-1)).toMatchObject({
      role: "tool",
      tool_call_id: "a",
      content: expect.stringContaining("失败")
    });
    expect(JSON.stringify(result)).not.toContain("private-sql");
  });

  it.each([
    ["坏 JSON", "{"],
    ["缺少字段", "{}"],
    ["类型不符", '{"keyword":1}']
  ])("%s 被拒绝，下一轮可修正参数", async (_, args) => {
    const { run, http, execute, request } = setup();
    http
      .mockResolvedValueOnce(reply("", call("bad", args)))
      .mockResolvedValueOnce(reply("", call("correct")))
      .mockResolvedValueOnce(reply("完成"));
    const result = await run();
    expect(result.steps[0].toolCalls[0].result.ok).toBe(false);
    expect(request(1).messages.at(-1)).toMatchObject({
      role: "tool",
      tool_call_id: "bad",
      content: expect.stringContaining("参数")
    });
    expect(execute).toHaveBeenCalledTimes(1);
    expect(result.finishReason).toBe("completed");
  });

  it("未注册和越权调用均无副作用，工具清单及纠错提示隐藏受限工具", async () => {
    const { run, http, execute, request } = setup({ allowedRoles: ["worker"] });
    http
      .mockResolvedValueOnce(reply("", call("x", "{}", "unknown"), call("y")))
      .mockResolvedValueOnce(reply("完成"));
    const result = await run();
    expect(request(0).tools).toBeUndefined();
    expect(result.steps[0].toolCalls.map((t) => t.result.ok)).toEqual([false, false]);
    expect(request(1).messages[2].content).not.toContain("lookup");
    expect(request(1).messages[3].content).toContain("无权");
    expect(execute).not.toHaveBeenCalled();
  });

  // 虚拟时间只推进本地定时器，模拟底层请求不响应中止的情况。
  it("模型挂起时整体超时，传给 fetch 的 signal 被中止", async () => {
    vi.useFakeTimers();
    const { http, runtime } = setup();
    http.mockImplementationOnce(() => new Promise<Response>(() => {}));
    const pending = runtime.run({ messages: [question], timeoutMs: 100 }, context);
    await vi.advanceTimersByTimeAsync(100);
    expect((await pending).finishReason).toBe("timeout");
    expect(http.mock.calls[0][1]?.signal?.aborted).toBe(true);
  });

  it("单工具超时只取消该工具，模型仍能继续回答", async () => {
    vi.useFakeTimers();
    const { http, execute, run } = setup({ timeoutMs: 20, execute: () => new Promise(() => {}) });
    http.mockResolvedValueOnce(reply("", call("a"))).mockResolvedValueOnce(reply("稍后重试"));
    const pending = run();
    await vi.advanceTimersByTimeAsync(20);
    const result = await pending;
    expect(result.finishReason).toBe("completed");
    expect(execute.mock.calls[0][1].signal?.aborted).toBe(true);
    expect(result.steps[0].toolCalls[0].result).toMatchObject({
      ok: false,
      content: expect.stringContaining("超时")
    });
  });

  it("整组工具中途取消时保留已完成 trace，历史不留下未配对的调用", async () => {
    const controller = new AbortController();
    const { http, runtime, execute } = setup({
      execute: async (_, ctx) => {
        if (ctx.callId === "b") controller.abort();
        return { ok: true, content: "完成" };
      }
    });
    http.mockResolvedValueOnce(reply("", call("a"), call("b"), call("c")));
    const result = await runtime.run({ messages: [question], signal: controller.signal }, context);
    expect(result.finishReason).toBe("error");
    expect(result.messages).toEqual([question]);
    expect(result.steps[0].toolCalls.map((t) => t.call.id)).toEqual(["a"]);
    expect(execute).toHaveBeenCalledTimes(2);
    expect(http).toHaveBeenCalledTimes(1);
  });

  it("runStream 先聚合参数，再回传工具结果，最后展示第二轮文字", async () => {
    const { runtime, http, execute, request } = setup();
    function response(...choices: unknown[]) {
      const events = choices.map(
        (choice) => "data: " + JSON.stringify({ choices: [choice] }) + "\n\n"
      );
      return new Response(events.join("") + "data: [DONE]\n\n");
    }
    http
      .mockResolvedValueOnce(
        response(
          {
            delta: {
              tool_calls: [{ index: 0, id: "c1", function: { name: "lookup", arguments: '{"key' } }]
            }
          },
          {
            delta: { tool_calls: [{ index: 0, function: { arguments: 'word":"上分"}' } }] },
            finish_reason: "tool_calls"
          }
        )
      )
      .mockResolvedValueOnce(
        response(
          { delta: { content: "查询" } },
          { delta: { content: "完成" }, finish_reason: "stop" }
        )
      );
    const events = [];
    for await (const event of runtime.runStream({ messages: [question] }, context))
      events.push(event);
    expect(events.map((e) => e.type)).toEqual([
      "step_start",
      "tool_call_start",
      "tool_call_end",
      "step_start",
      "text_delta",
      "text_delta",
      "done"
    ]);
    expect(execute).toHaveBeenCalledOnce();
    expect(request(1).messages.at(-1)).toMatchObject({
      role: "tool",
      tool_call_id: "c1",
      content: "上分-c1"
    });
    expect(events.at(-1)).toMatchObject({
      result: { answer: "查询完成", usage: { llmCalls: 2, toolCalls: 1 } }
    });
  });

  it("参数看似完整但未收到 DONE 时不执行工具", async () => {
    const { runtime, http, execute } = setup();
    const delta = { tool_calls: [{ index: 0, ...call("c1") }] };
    http.mockResolvedValueOnce(
      new Response(
        "data: " + JSON.stringify({ choices: [{ delta, finish_reason: "tool_calls" }] }) + "\n\n"
      )
    );
    const events = [];
    for await (const event of runtime.runStream({ messages: [question] }, context))
      events.push(event.type);
    expect(events).toEqual(["step_start", "error"]);
    expect(execute).not.toHaveBeenCalled();
  });
});
it("strict retrieval hands off when vector search is unavailable", async () => {
  const retrieve = vi.fn().mockRejectedValue(new Error("offline"));
  const runtime = new AgentRuntime({
    llm: {} as never,
    tools: new ToolRegistry(),
    knowledgeBase: { retrieve } as never,
    requireVector: true,
    env: { timeoutMs: 5000, maxSteps: 4, historyLimit: 8 }
  });
  const message = { role: "user" as const, content: "物资搜撤的目标物资归谁" };
  const result = await runtime.run({ messages: [message] }, context);
  expect(retrieve).toHaveBeenCalledWith({
    question: message.content,
    source: "manual:public",
    requireVector: true
  });
  expect(result.answer).toContain("人工");
  await runtime.run({ messages: [message], knowledgeSource: "product:P-71128" }, context);
  expect(retrieve).toHaveBeenLastCalledWith({
    question: message.content,
    source: "product:P-71128",
    requireVector: true
  });
  for await (const event of runtime.runStream(
    { messages: [message], knowledgeSource: "product:P-16213" },
    context
  )) {
    void event;
  }
  expect(retrieve).toHaveBeenLastCalledWith({
    question: message.content,
    source: "product:P-16213",
    requireVector: true
  });
});
it("strict mode hands off without a knowledge base", async () => {
  const runtime = new AgentRuntime({
    llm: {} as never,
    tools: new ToolRegistry(),
    requireVector: true,
    env: { timeoutMs: 5000, maxSteps: 4, historyLimit: 8 }
  });
  const result = await runtime.run(
    { messages: [{ role: "user", content: "航天探路的物资归谁" }] },
    context
  );
  expect(result.answer).toContain("人工");
});
it("returns the retrieved evidence in strict mode", async () => {
  const http = vi.fn<typeof fetch>().mockResolvedValue(reply("回答"));
  vi.stubGlobal("fetch", http);
  const hit = {
    chunk: { id: "K1", source: "product:P-71128", title: "物资搜撤", text: "原文" },
    score: 0.1,
    matchedBy: "vector"
  };
  const retrieve = vi.fn().mockResolvedValue([hit]);
  const knowledgeBase = { retrieve, buildContextText: vi.fn().mockReturnValue("原文") };
  const llm = new QwenProvider({
    baseUrl: "https://model.invalid/v1",
    apiKey: "test-only",
    model: "qwen-test",
    vlModel: "unused",
    embeddingModel: "unused"
  });
  const runtime = new AgentRuntime({
    llm,
    tools: new ToolRegistry(),
    knowledgeBase: knowledgeBase as never,
    requireVector: true,
    env: { timeoutMs: 5000, maxSteps: 4, historyLimit: 8 }
  });
  const message = { role: "user" as const, content: "端游物资搜撤的目标物资归谁" };
  const result = await runtime.run(
    { messages: [message], knowledgeSource: "product:P-71128" },
    context
  );
  expect(result.knowledgeHits).toEqual([hit]);
  expect(retrieve).toHaveBeenCalledWith({
    question: message.content,
    source: "product:P-71128",
    requireVector: true
  });
});
it("customer service resolves scope and requires vector retrieval", async () => {
  const { CustomerService } = await import("../../src/integration/customer-service");
  const retrieve = vi.fn().mockRejectedValue(new Error("offline"));
  const service = new CustomerService({
    llm: {} as never,
    knowledgeBase: { retrieve } as never,
    env: { timeoutMs: 5000, maxSteps: 4, historyLimit: 8 }
  });
  expect((await service.answer({ question: "物资搜撤的目标物资归谁" }, context)).kind).toBe(
    "ambiguous"
  );
  expect(retrieve).not.toHaveBeenCalled();
  expect(
    (await service.answer({ question: "目标物资归谁", productId: "P-71128" }, context)).kind
  ).toBe("handoff");
  expect(retrieve).toHaveBeenLastCalledWith({
    question: "目标物资归谁",
    source: "product:P-71128",
    requireVector: true
  });
});
it("customer service exposes scoped vector evidence and fails closed", async () => {
  const { CustomerService } = await import("../../src/integration/customer-service");
  const good = {
    chunk: { source: "product:P-71128", title: "规则", text: "原文", tags: ["internal"] },
    matchedBy: "vector",
    score: 1
  };
  const run = vi
    .spyOn(AgentRuntime.prototype, "run")
    .mockResolvedValue({
      finishReason: "completed",
      answer: "回答",
      knowledgeHits: [good]
    } as never);
  const service = new CustomerService({
    llm: {} as never,
    knowledgeBase: {} as never,
    env: { timeoutMs: 5000, maxSteps: 4, historyLimit: 8 }
  });
  const input = { question: "目标物资归谁", productId: "P-71128" };
  const result = await service.answer(input, context);
  expect(result.kind).toBe("answer");
  if (result.kind === "answer")
    expect(result.evidence).toEqual([{ title: "规则", text: "原文", matchedBy: "vector" }]);
  run.mockResolvedValueOnce({
    finishReason: "completed",
    answer: "回答",
    knowledgeHits: [good, { ...good, chunk: { ...good.chunk, source: "product:P-16213" } }]
  } as never);
  expect((await service.answer(input, context)).kind).toBe("handoff");
  run.mockResolvedValueOnce({
    finishReason: "completed",
    answer: "回答",
    knowledgeHits: [good, { ...good, matchedBy: "keyword" }]
  } as never);
  expect((await service.answer(input, context)).kind).toBe("handoff");
  run.mockRestore();
});
