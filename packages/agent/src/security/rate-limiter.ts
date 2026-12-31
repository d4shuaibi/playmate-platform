/**
 * 限流（第7周：限流）。
 * 算法：Redis 滑动窗口（ZSET：member=请求唯一 ID，score=时间戳），
 * 限制用户级对话频率与工具级调用频率，防止脚本刷接口烧 token。
 */

/** 限流策略配置。 */
export type RateLimitRule = {
  /** 窗口长度（毫秒） */
  windowMs: number;
  /** 窗口内最大请求数 */
  maxRequests: number;
};

/** 默认策略：用户对话 10 次/分钟；单会话工具调用 30 次/分钟；全局限额由部署层另行配置。 */
export const DEFAULT_RATE_LIMITS = {
  chatPerUser: { windowMs: 60_000, maxRequests: 10 } satisfies RateLimitRule,
  toolPerSession: { windowMs: 60_000, maxRequests: 30 } satisfies RateLimitRule
};

export type RateLimitResult = {
  allowed: boolean;
  /** 当前窗口已用次数 */
  current: number;
  /** 被限流时还需等待的毫秒数（前端提示「操作太频繁，请稍后再试」） */
  retryAfterMs?: number;
};

export class RateLimiter {
  constructor(private readonly redis: import("ioredis").Redis) {}

  /**
   * 检查并消耗一次配额。
   * 实现步骤（建议 Lua 脚本保证原子性）：
   * 1. ZREMRANGEBYSCORE key 清除窗口外记录。
   * 2. ZCARD 统计当前窗口请求数；≥maxRequests → allowed=false，retryAfterMs=最早记录出窗时间。
   * 3. 否则 ZADD 当前请求并设置 key 过期时间（=windowMs），allowed=true。
   */
  async consume(key: string, rule: RateLimitRule): Promise<RateLimitResult> {
    throw new Error("Not implemented: RateLimiter.consume", { cause: { key, rule } });
  }

  /** 构造用户对话限流键：`agent:rl:chat:{userId}`。 */
  static chatKey(userId: string): string {
    throw new Error("Not implemented: RateLimiter.chatKey", { cause: userId });
  }

  /** 构造会话工具限流键：`agent:rl:tool:{sessionId}`。 */
  static toolKey(sessionId: string): string {
    throw new Error("Not implemented: RateLimiter.toolKey", { cause: sessionId });
  }
}
