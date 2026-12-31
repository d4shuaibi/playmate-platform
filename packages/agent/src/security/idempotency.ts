/**
 * 幂等与并发控制（第7周）。
 * 场景：模型重试/用户重复点击/回调重放导致同一写操作被执行多次（重复退款是资金事故）。
 * 实现：Redis `SET key value NX PX ttl` 抢占执行权；执行中其他请求得到「处理中」而非重复执行。
 */

/** 幂等执行结果状态。 */
export type IdempotentResult<T> =
  | { status: "executed"; value: T }
  | { status: "in_progress" }
  | { status: "replayed"; value: T };

export class IdempotencyGuard {
  constructor(
    private readonly redis: import("ioredis").Redis,
    private readonly options?: {
      /** 执行结果保留时长（毫秒），默认 24h：覆盖用户重复点击/模型重试/微信回调重放窗口 */
      resultTtlMs?: number;
      /** 执行锁最长持有时间（毫秒），默认 60s：防止执行方崩溃后永久卡死 */
      lockTtlMs?: number;
    }
  ) {}

  /**
   * 以幂等方式执行写操作。
   * Key 建议：`agent:idem:{action}:{userId}:{orderId}`（同一用户同一订单同一动作只执行一次）。
   * 实现步骤：
   * 1. GET key：已有完成结果 → 返回 replayed（直接返回首次结果，不重复执行）。
   * 2. SET key "running" NX PX lockTtl：未抢到锁 → 返回 in_progress（上层提示处理中）。
   * 3. 抢到锁后执行 task：成功则把结果 JSON 写入 key 并设置 resultTtl；失败删除锁允许重试。
   * 4. 所有路径都要考虑 Redis 异常：此时选择「拒绝执行并告警」而不是降级为无幂等执行（写操作宁可失败不可重复）。
   */
  async execute<T>(key: string, task: () => Promise<T>): Promise<IdempotentResult<T>> {
    throw new Error("Not implemented: IdempotencyGuard.execute", { cause: { key, task } });
  }

  /** 构造标准幂等键（action=refund/complaint 等）。 */
  static buildKey(parts: { action: string; userId: string; resourceId: string }): string {
    throw new Error("Not implemented: IdempotencyGuard.buildKey", { cause: parts });
  }
}
