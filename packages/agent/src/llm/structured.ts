import type { z } from "zod";
import type { ChatMessage, LLMProvider } from "./types";

/**
 * 结构化输出工具（第1周：结构化输出）。
 * 用途：意图分类、用户偏好抽取、售后投诉要素提取、评测打分等必须拿到合法 JSON 的场景。
 * 原则：模型输出永远不可信，必须过 Zod 校验；失败时有限次重试，重试仍失败则抛错。
 */

/** 从模型自由文本中提取首个完整 JSON 对象/数组（兼容 ```json 代码块包裹与前后解释文字）。 */
export const extractJson = (rawText: string): string => {
  throw new Error("Not implemented: extractJson", { cause: rawText });
};

/**
 * 构造结构化输出的 system 提示词。
 * 实现步骤：
 * 1. 描述目标结构（字段名、类型、是否必填、枚举取值），可附 JSON Schema。
 * 2. 明确约束：只输出 JSON、不要 Markdown 代码块、不要解释性文字、缺省值规则。
 * 3. 附带 1～2 个 few-shot 示例（按 schemaName 由调用方提供）。
 */
export const buildStructuredSystemPrompt = (params: {
  schemaName: string;
  jsonSchema: Record<string, unknown>;
  examples?: string[];
}): string => {
  throw new Error("Not implemented: buildStructuredSystemPrompt", { cause: params });
};

/**
 * 通用结构化输出：调用 provider → 提取 JSON → Zod 校验 → 失败重试。
 * 实现步骤：
 * 1. 首次调用前注入 buildStructuredSystemPrompt 生成的 system 消息。
 * 2. 收到响应后 extractJson + JSON.parse，再用 schema.safeParse 校验。
 * 3. 校验失败：把「错误信息 + 原输出」作为新的 user 消息追加，要求模型修正，最多 retries 次。
 * 4. 全部失败抛出结构化错误（包含最后一次 ZodError，便于 Langfuse 记录）。
 */
export const generateStructured = async <T>(params: {
  provider: LLMProvider;
  schema: z.ZodType<T>;
  schemaName: string;
  messages: ChatMessage[];
  /** 最大修正重试次数（不含首次调用），默认 1 */
  retries?: number;
  signal?: AbortSignal;
}): Promise<T> => {
  throw new Error("Not implemented: generateStructured", { cause: params });
};
