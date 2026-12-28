import { parseEventStream, toChatStreamEvents } from "./stream";
import type { ChatStreamEvent } from "./types";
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

/** 两种模式共用请求参数与错误脱敏。成功的流式响应必须原样交给读取器。 */
async function requestChat(
  provider: string,
  apiKey: string,
  baseUrl: string,
  model: string,
  options: ChatRequestOptions,
  stream: boolean
): Promise<Response> {
  const key = apiKey.trim();
  if (!key) throw new LLMRequestError("请配置 " + provider.toUpperCase() + "_API_KEY", provider);
  const { messages, tools, toolChoice, temperature, maxTokens, signal } = options;
  signal?.throwIfAborted();
  try {
    const response = await fetch(baseUrl.replace(/\/+$/, "") + "/chat/completions", {
      method: "POST",
      headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        messages,
        stream,
        stream_options: stream ? { include_usage: true } : undefined,
        // 商品客服使用非思考模式，工具调用后只需回传标准消息。
        thinking: provider === "deepseek" ? { type: "disabled" } : undefined,
        tools,
        tool_choice: toolChoice,
        temperature,
        max_tokens: maxTokens
      }),
      signal
    });
    if (!response.ok) {
      const body = await response.text();
      throw new LLMRequestError(
        provider + " HTTP " + response.status + errorCode(body, key),
        provider,
        response.status
      );
    }
    return response;
  } catch (error) {
    signal?.throwIfAborted();
    if (error instanceof LLMRequestError || (error instanceof Error && error.name === "AbortError"))
      throw error;
    throw new LLMRequestError(provider + " 请求失败", provider);
  }
}

export async function completeChat(
  provider: string,
  apiKey: string,
  baseUrl: string,
  model: string,
  options: ChatRequestOptions
): Promise<ChatCompletionResult> {
  const response = await requestChat(provider, apiKey, baseUrl, model, options, false);
  try {
    const { choices, usage } = completion.parse(await response.json());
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
    options.signal?.throwIfAborted();
    throw new LLMRequestError(provider + " 返回的对话数据格式异常", provider, response.status);
  }
}

/** yield* 逐条转发事件，外层退出迭代时，内层读取器也会进入 finally。 */
export async function* streamChat(
  provider: string,
  apiKey: string,
  baseUrl: string,
  model: string,
  options: ChatRequestOptions
): AsyncGenerator<ChatStreamEvent> {
  try {
    const response = await requestChat(provider, apiKey, baseUrl, model, options, true);
    if (!response.body) throw new LLMRequestError(provider + " 响应为空", provider);
    yield* toChatStreamEvents(parseEventStream(response.body, options.signal));
  } catch (error) {
    options.signal?.throwIfAborted();
    yield {
      type: "error",
      error:
        error instanceof LLMRequestError
          ? error
          : new LLMRequestError(provider + " 流式响应中断或格式异常", provider)
    };
  }
}
