/**
 * 重试策略（第2周：最大执行步数、超时和重试中的「重试」部分）。
 * 只对「可重试错误」重试：网络错误、HTTP 429、HTTP 5xx、超时。
 * 4xx（400/401/403/404）属于业务/鉴权错误，重试无意义，直接抛出。
 */

export type RetryOptions = {
  /** 最大重试次数（不含首次执行），默认 2 */
  retries?: number;
  /** 首次退避基数（毫秒），默认 500；之后指数增长：base * 2^n */
  baseDelayMs?: number;
  /** 单次退避上限（毫秒），默认 4000 */
  maxDelayMs?: number;
  /** 中止信号：等待退避期间也要可中断 */
  signal?: AbortSignal;
  /** 每次重试前的回调（记录日志/Langfuse event） */
  onRetry?: (error: unknown, attempt: number, delayMs: number) => void;
};

/** 判断错误是否可重试：优先读取 error.status / error.name（TimeoutError、LLMRequestError 等）。 */
export const isRetryableError = (error: unknown): boolean => {
  throw new Error("Not implemented: isRetryableError", { cause: error });
};

/** 计算第 attempt 次重试的退避时间：指数退避 + 随机抖动（±20%），避免多实例同时重试造成惊群。 */
export const computeBackoffMs = (attempt: number, options?: RetryOptions): number => {
  throw new Error("Not implemented: computeBackoffMs", { cause: { attempt, options } });
};

/**
 * 执行带重试的任务。
 * 实现步骤：
 * 1. 循环执行 task；成功立即返回。
 * 2. 捕获错误：isRetryableError=false 或重试次数用尽 → 抛出最后一次错误。
 * 3. 否则 computeBackoffMs 计算等待时间，onRetry 回调，可中断的 sleep 后进入下一次尝试。
 */
export const withRetry = async <T>(
  task: (attempt: number) => Promise<T>,
  options?: RetryOptions
): Promise<T> => {
  throw new Error("Not implemented: withRetry", { cause: { task, options } });
};
