import type { ComplaintState } from "./complaint-state";

/**
 * Checkpoint 与任务恢复（第4周：Checkpoint 和任务恢复）。
 * 目标：服务重启/人工审核等待期间，工作流状态可持久化并可从断点继续。
 * 存储选型：Redis（短期、带 TTL，与现有基础设施一致）；需要长期审计时再换 PostgresSaver。
 */

/** 一个工作流实例的持久化快照（thread_id = sessionId）。 */
export type WorkflowCheckpoint = {
  threadId: string;
  /** 当前停留节点名（恢复时从该节点继续） */
  currentNode: string;
  state: ComplaintState;
  /** LangGraph 原生 checkpoint 序列化内容（若直接用其 Saver，则本字段保存原始值） */
  raw?: unknown;
  savedAt: number;
};

export class RedisCheckpointer {
  constructor(
    private readonly redis: import("ioredis").Redis,
    private readonly options?: { ttlSeconds?: number }
  ) {}

  /** 保存快照：key=`agent:checkpoint:{threadId}`，JSON 序列化 + 续 TTL（人工审核可能等待较久，TTL ≥ 3 天）。 */
  async save(checkpoint: WorkflowCheckpoint): Promise<void> {
    throw new Error("Not implemented: RedisCheckpointer.save", { cause: checkpoint });
  }

  /** 读取快照：不存在返回 null（表示新流程）。 */
  async load(threadId: string): Promise<WorkflowCheckpoint | null> {
    throw new Error("Not implemented: RedisCheckpointer.load", { cause: threadId });
  }

  /** 删除快照（流程 done/failed 且会话结束后清理）。 */
  async delete(threadId: string): Promise<void> {
    throw new Error("Not implemented: RedisCheckpointer.delete", { cause: threadId });
  }

  /**
   * 适配为 LangGraph 可消费的 Saver。
   * 实现方式二选一：
   * 1. 直接使用 @langchain/langgraph-checkpoint-redis（如引入该包）；
   * 2. 自行实现 BaseCheckpointSaver 接口（getTuple/put/list/putWrites），内部委托 save/load。
   */
  toLangGraphSaver(): unknown {
    throw new Error("Not implemented: RedisCheckpointer.toLangGraphSaver");
  }
}
