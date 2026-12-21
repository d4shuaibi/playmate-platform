/** 记录配置的超时阈值，便于调用方区分超时和外部取消。 */
export class TimeoutError extends Error {
  constructor(readonly timeoutMs: number) {
    super(`操作超时（>${timeoutMs}ms）`);
    this.name = "TimeoutError";
  }
}

/**
 * 等待任务完成、上层取消或本次调用超时，以最先发生的事件为准。
 * 超时抛出 TimeoutError，外部取消保留原始原因。
 * 任务需将 signal 传给支持取消的 I/O 接口，结束等待无法撤销已提交的操作。
 */
export const withTimeout = async <T>(
  task: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  outerSignal?: AbortSignal
): Promise<T> => {
  // 上层已取消时直接退出，避免启动任务或创建计时器。
  outerSignal?.throwIfAborted();
  // 每次调用独立控制超时，单个工具超时不会取消整个会话。
  const controller = new AbortController();
  const cancel = () => controller.abort(outerSignal?.reason);
  outerSignal?.addEventListener("abort", cancel, { once: true });
  const timer = setTimeout(() => controller.abort(new TimeoutError(timeoutMs)), timeoutMs);
  const { signal } = controller;
  // 将中止信号转为可参与竞速的 Promise，即使任务忽略信号，调用方也能结束等待。
  let rejectAbort: (reason: unknown) => void;
  const aborted = new Promise<never>((_, reject) => {
    rejectAbort = reject;
  });
  const onAbort = () => rejectAbort(signal.reason);
  signal.addEventListener("abort", onAbort, { once: true });
  try {
    return await Promise.race([
      aborted,
      Promise.resolve().then(() => {
        // 任务在微任务中启动，执行前检查这段间隙内是否发生取消。
        signal.throwIfAborted();
        return task(signal);
      })
    ]);
  } finally {
    // 成功、失败和取消都会经过这里，避免外层信号长期持有已结束的任务。
    clearTimeout(timer);
    signal.removeEventListener("abort", onAbort);
    outerSignal?.removeEventListener("abort", cancel);
  }
};
