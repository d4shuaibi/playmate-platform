import type { ChatMessage, LLMProvider } from "../llm/types";

/**
 * 上下文压缩（第3周：多轮对话与上下文压缩）。
 * 问题：长会话直接全量塞给模型 → token 成本高、超出上下文窗口、关键信息被稀释。
 * 策略：保留最近 N 条原文，更早的消息让模型总结为一条「会话摘要」system 消息。
 */

/** 粗略 token 估算：中文按字、英文按词近似（无需引入 tokenizer，误差可接受；用于触发压缩阈值）。 */
export const estimateTokens = (messages: ChatMessage[]): number => {
  throw new Error("Not implemented: estimateTokens", { cause: messages });
};

/** 判断是否需要压缩：消息数 > maxMessages 或估算 token > maxTokens。 */
export const shouldCompress = (
  messages: ChatMessage[],
  limits: { maxMessages: number; maxTokens: number }
): boolean => {
  throw new Error("Not implemented: shouldCompress", { cause: { messages, limits } });
};

/**
 * 压缩历史。
 * 实现步骤：
 * 1. 拆分：头部已有摘要（若有）+ 旧消息 = 待压缩段；最近 keepRecent 条 = 保留段。
 * 2. 调 llm.chat（toolChoice=none，低 temperature）把待压缩段总结为中文摘要，
 *    要求保留：用户游戏偏好/预算/订单号/售后诉求/已承诺事项，丢弃寒暄。
 * 3. 输出新数组：[system 摘要, ...保留段]，保证 role 交替合法、tool 消息不与其 assistant 拆散。
 */
export const compressHistory = async (params: {
  llm: LLMProvider;
  messages: ChatMessage[];
  /** 保留的最近原文条数（默认 10，且必须是偶数附近以维持 user/assistant 配对） */
  keepRecent?: number;
  signal?: AbortSignal;
}): Promise<ChatMessage[]> => {
  throw new Error("Not implemented: compressHistory", { cause: params });
};
