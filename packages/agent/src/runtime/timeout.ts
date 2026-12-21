/**
 * 超时控制（第2周：最大执行步数、超时和重试中的「超时」部分）。
 * 实现基于 Promise.race + AbortController，确保超时不仅拒绝 Promise，还能中断底层 fetch/IO。
 */

/** 超时错误：携带实际耗时配置，便于日志与监控。 */
export class TimeoutError extends Error {
  constructor(readonly timeoutMs: number) {
    super(`操作超时（>${timeoutMs}ms）`);
    this.name = "TimeoutError";
  }
}

/**
 * 给任意异步任务加超时。
 * 实现步骤：
 * 1. 创建内部 AbortController；外部 signal 触发时同步中止（监听 abort 事件）。
 * 2. setTimeout 到时：controller.abort() + reject(TimeoutError)。
 * 3. task 正常 settle 时 clearTimeout 并移除外部监听（避免定时器泄漏）。
 * 4. task 接收内部 signal，要求所有 fetch/Redis/PG 调用都透传该 signal。
 */
export const withTimeout = async <T>(
  task: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  outerSignal?: AbortSignal
): Promise<T> => {
  throw new Error("Not implemented: withTimeout", { cause: { task, timeoutMs, outerSignal } });
};
