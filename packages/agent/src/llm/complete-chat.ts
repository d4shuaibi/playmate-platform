import { z } from "zod";
import { LLMRequestError } from "./types";
import type { ChatRequestOptions, ChatCompletionResult } from "./types";

const count = z.number().int().nonnegative();
const choiceSchema = z.object({
  finish_reason: z.string().min(1),
  message: z.object({
    content: z.string().nullish(),
    tool_calls: z
      .array(
        z.object({
          id: z.string().min(1),
          type: z.literal("function"),
          function: z.object({ name: z.string().min(1), arguments: z.string() })
        })
      )
      .nullish()
  })
});
const completion = z.object({
  choices: z.array(z.unknown()).min(1),
  usage: z.object({ prompt_tokens: count, completion_tokens: count, total_tokens: count }).nullish()
});

// 只保留标准错误码，服务端报错原文可能包含密钥或用户消息。
function errorCode(body: string, key: string) {
  try {
    const code: unknown = JSON.parse(body)?.error?.code;
    if (
      typeof code === "string" &&
      /^[a-zA-Z][\w.-]{0,63}$/.test(code) &&
      !code.includes(key) &&
      !/^sk-/i.test(code)
    )
      return " (" + code + ")";
  } catch {
    /* 网关可能返回 HTML */
  }
  return "";
}

export async function completeChat(
  provider: string,
  apiKey: string,
  baseUrl: string,
  model: string,
  options: ChatRequestOptions
): Promise<ChatCompletionResult> {
  const key = apiKey.trim();
  if (!key) throw new LLMRequestError("请配置 " + provider.toUpperCase() + "_API_KEY", provider);
  const { messages, tools, toolChoice, temperature, maxTokens, signal } = options;
  signal?.throwIfAborted();
  let response: Response;
  let body: string;
  try {
    response = await fetch(baseUrl.replace(/\/+$/, "") + "/chat/completions", {
      method: "POST",
      headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        messages,
        stream: false,
        tools,
        tool_choice: toolChoice,
        temperature,
        max_tokens: maxTokens
      }),
      signal
    });
    body = await response.text();
  } catch (error) {
    signal?.throwIfAborted();
    if (error instanceof Error && error.name === "AbortError") throw error;
    throw new LLMRequestError(provider + " 请求失败", provider);
  }
  if (!response.ok)
    throw new LLMRequestError(
      provider + " HTTP " + response.status + errorCode(body, key),
      provider,
      response.status
    );
  try {
    const { choices, usage } = completion.parse(JSON.parse(body));
    const { message, finish_reason } = choiceSchema.parse(choices[0]);
    const toolCalls = message.tool_calls ?? [];
    if (message.content == null && !toolCalls.length && finish_reason !== "content_filter")
      throw new Error();
    return {
      text: message.content ?? "",
      toolCalls,
      finishReason: finish_reason,
      usage: usage
        ? {
            promptTokens: usage.prompt_tokens,
            completionTokens: usage.completion_tokens,
            totalTokens: usage.total_tokens
          }
        : undefined
    };
  } catch {
    throw new LLMRequestError(provider + " 返回的对话数据格式异常", provider, response.status);
  }
}
