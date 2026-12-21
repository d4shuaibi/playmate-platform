import type { ChatMessage } from "../llm/types";

/**
 * 多轮对话会话存储（第3周：多轮对话）。
 * 存储介质：Redis（会话缓存，带 TTL），业务长期归档可后续落 PostgreSQL。
 * Key 约定：`agent:session:{sessionId}:messages`（JSON 数组），`agent:session:{sessionId}:meta`。
 */

/** 会话元信息：用于列表展示、审计与过期管理。 */
export type SessionMeta = {
  sessionId: string;
  userId: string;
  createdAt: number;
  updatedAt: number;
  /** 最近一次上下文压缩时间（压缩摘要作为一条 system 消息保留在 messages 头部） */
  compressedAt?: number;
};

export interface ConversationStore {
  /** 读取完整消息历史；不存在返回空数组（新会话）。 */
  loadMessages(sessionId: string): Promise<ChatMessage[]>;
  /** 读取元信息；不存在返回 null。 */
  loadMeta(sessionId: string): Promise<SessionMeta | null>;
  /** 追加消息（一次 run 结束后批量写入 assistant/tool 消息），并刷新 updatedAt 与 TTL。 */
  appendMessages(sessionId: string, userId: string, messages: ChatMessage[]): Promise<void>;
  /** 全量覆盖（上下文压缩后调用：摘要 + 最近 N 条原消息）。 */
  replaceMessages(sessionId: string, messages: ChatMessage[]): Promise<void>;
  /** 清空会话（用户点击「新对话」/注销时调用）。 */
  clear(sessionId: string): Promise<void>;
}

/**
 * Redis 实现。
 * 注意点：
 * 1. TTL 建议 7 天（与小程序登录态近似），每次写入滑动续期。
 * 2. 读写都要处理 JSON 解析失败（数据损坏时返回空历史而不是让请求 500）。
 * 3. append 需要 WATCH/MULTI 或 Lua 保证并发下不丢消息（同一用户两个标签页同时聊）。
 */
export class RedisConversationStore implements ConversationStore {
  constructor(
    /** ioredis 实例（由 integration 层注入，便于测试替换为内存实现） */
    private readonly redis: import("ioredis").Redis,
    private readonly options?: { ttlSeconds?: number }
  ) {}

  async loadMessages(sessionId: string): Promise<ChatMessage[]> {
    throw new Error("Not implemented: RedisConversationStore.loadMessages", { cause: sessionId });
  }

  async loadMeta(sessionId: string): Promise<SessionMeta | null> {
    throw new Error("Not implemented: RedisConversationStore.loadMeta", { cause: sessionId });
  }

  async appendMessages(sessionId: string, userId: string, messages: ChatMessage[]): Promise<void> {
    throw new Error("Not implemented: RedisConversationStore.appendMessages", {
      cause: { sessionId, userId, messages }
    });
  }

  async replaceMessages(sessionId: string, messages: ChatMessage[]): Promise<void> {
    throw new Error("Not implemented: RedisConversationStore.replaceMessages", {
      cause: { sessionId, messages }
    });
  }

  async clear(sessionId: string): Promise<void> {
    throw new Error("Not implemented: RedisConversationStore.clear", { cause: sessionId });
  }
}
