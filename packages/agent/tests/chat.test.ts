import { describe, it, expect, vi, afterEach } from "vitest";
import { QwenProvider } from "../src/llm/qwen.provider";
import { DeepSeekProvider } from "../src/llm/deepseek.provider";
const config = {
  apiKey: "fake-key",
  baseUrl: "https://mock.invalid/v1/",
  model: "test",
  vlModel: "vl",
  embeddingModel: "emb"
};
const options = { messages: [{ role: "user" as const, content: "private-message" }] };
afterEach(() => vi.unstubAllGlobals());
for (const Provider of [QwenProvider, DeepSeekProvider]) {
  const client = new Provider(config);
  describe(client.name, () => {
    it("maps text and usage", async () => {
      const fetch = vi.fn().mockResolvedValue(
        Response.json({
          choices: [{ finish_reason: "stop", message: { content: "好" } }],
          usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 }
        })
      );
      vi.stubGlobal("fetch", fetch);
      const signal = new AbortController().signal;
      expect(await client.chat({ ...options, temperature: 0, maxTokens: 12, signal })).toEqual({
        text: "好",
        finishReason: "stop",
        toolCalls: [],
        usage: { promptTokens: 1, completionTokens: 2, totalTokens: 3 }
      });
      const [url, init] = fetch.mock.calls[0];
      expect(url).toBe(config.baseUrl + "chat/completions");
      expect(init).toMatchObject({
        method: "POST",
        headers: { Authorization: "Bearer fake-key" },
        signal
      });
      expect(JSON.parse(init.body)).toEqual({
        ...options,
        ...(client.name === "deepseek" ? { thinking: { type: "disabled" } } : {}),
        model: "test",
        temperature: 0,
        max_tokens: 12,
        stream: false
      });
    });
    it("maps tool calls", async () => {
      const call = { id: "c", type: "function", function: { name: "lookup", arguments: "{}" } };
      const tools = [
        {
          type: "function" as const,
          function: { name: "lookup", description: "lookup", parameters: {} }
        }
      ];
      const fetch = vi.fn().mockResolvedValue(
        Response.json({
          choices: [{ finish_reason: "tool_calls", message: { content: null, tool_calls: [call] } }]
        })
      );
      vi.stubGlobal("fetch", fetch);
      expect(await client.chat({ ...options, tools, toolChoice: "auto" })).toEqual({
        text: "",
        toolCalls: [call],
        finishReason: "tool_calls"
      });
      expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({ tools, tool_choice: "auto" });
    });
    it("rejects missing key and cancellation before fetch", async () => {
      const fetch = vi.fn();
      vi.stubGlobal("fetch", fetch);
      await expect(new Provider({ ...config, apiKey: " " }).chat(options)).rejects.toThrow(
        client.name.toUpperCase() + "_API_KEY"
      );
      await expect(client.chat({ ...options, signal: AbortSignal.abort() })).rejects.toMatchObject({
        name: "AbortError"
      });
      expect(fetch).not.toHaveBeenCalled();
    });
    it("sanitizes upstream errors", async () => {
      vi.stubGlobal(
        "fetch",
        vi
          .fn()
          .mockResolvedValue(
            Response.json(
              { error: { code: "RateLimit", message: "fake-key private-message" } },
              { status: 429 }
            )
          )
      );
      await expect(client.chat(options)).rejects.toMatchObject({
        name: "LLMRequestError",
        status: 429,
        provider: client.name,
        message: client.name + " HTTP 429 (RateLimit)"
      });
    });
    it.each(["invalid", '{"choices":[]}', '{"choices":[{"message":{}}]}'])(
      "rejects invalid responses %s",
      async (body) => {
        vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(body)));
        await expect(client.chat(options)).rejects.toMatchObject({
          name: "LLMRequestError",
          provider: client.name
        });
      }
    );
    it("wraps network failures", async () => {
      vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("fake-key")));
      await expect(client.chat(options)).rejects.toMatchObject({
        name: "LLMRequestError",
        message: client.name + " 请求失败"
      });
    });
  });
}
