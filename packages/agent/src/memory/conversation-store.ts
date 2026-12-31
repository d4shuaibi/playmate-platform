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
  /** 最近一次上下文压缩时间（压缩摘要作为一条 assistant 消息保留在 messages 头部） */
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

  private keys(id: string) {
    if (!id) throw new Error("缺少会话编号");
    // 花括号让同一会话的两个键落在同一个 Redis Cluster 分片上。
    const root = "agent:session:{" + encodeURIComponent(id) + "}:";
    return [root + "messages", root + "meta"];
  }

  async loadMessages(id: string): Promise<ChatMessage[]> {
    const raw = await this.redis.get(this.keys(id)[0]);
    try {
      const messages = JSON.parse(raw ?? "[]");
      return Array.isArray(messages) ? messages : [];
    } catch {
      return [];
    }
  }

  async loadMeta(id: string): Promise<SessionMeta | null> {
    const raw = await this.redis.get(this.keys(id)[1]);
    try {
      const meta = JSON.parse(raw ?? "null");
      return meta?.sessionId === id && meta.userId ? meta : null;
    } catch {
      return null;
    }
  }

  // 合并和写回在 Redis 内一次完成。两个窗口同时发消息，不会互相覆盖。
  // 已编码的数组直接拼接，避免 Lua 把空数组重新编码成空对象。
  private async write(id: string, userId: string, messages: ChatMessage[], replace: boolean) {
    if (!userId) throw new Error("缺少会话归属");
    const script = `
      local meta = redis.call('get',KEYS[2])
      local now = tonumber(ARGV[3])
      local info = meta and cjson.decode(meta) or {userId=ARGV[1],sessionId=ARGV[2],createdAt=now}
      if info.userId ~= ARGV[1] then return redis.error_reply('session owner mismatch') end
      local next = ARGV[4]
      if ARGV[5]=='replace' then
        if not meta then return redis.error_reply('session expired') end
        info.compressedAt=now
      else
        local old = redis.call('get',KEYS[1]) or '[]'
        if old~='[]' then
          if next=='[]' then next=old else next=string.sub(old,1,-2)..','..string.sub(next,2) end
        end
      end
      info.updatedAt=now
      redis.call('set',KEYS[2],cjson.encode(info),'EX',ARGV[6])
      redis.call('set',KEYS[1],next,'EX',ARGV[6])
      return 1`;
    await this.redis.eval(
      script,
      2,
      ...this.keys(id),
      userId,
      id,
      Date.now(),
      JSON.stringify(messages),
      replace ? "replace" : "append",
      this.options?.ttlSeconds ?? 604800
    );
  }

  async appendMessages(id: string, userId: string, messages: ChatMessage[]) {
    await this.write(id, userId, messages, false);
  }
  async replaceMessages(id: string, messages: ChatMessage[]) {
    const meta = await this.loadMeta(id);
    if (!meta) throw new Error("会话已过期");
    await this.write(id, meta.userId, messages, true);
  }
  async clear(id: string) {
    await this.redis.del(...this.keys(id));
  }
}
