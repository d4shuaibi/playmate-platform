import type { KnowledgeBase } from "../rag/knowledge-base";
import type { UserPreferenceStore } from "../memory/user-preference-store";
import type { TencentAsrClient } from "../multimodal/tencent-asr";
import type { AsrFileTaskJob, KnowledgeIngestJob, PreferenceExtractJob } from "./queues";

/**
 * BullMQ Worker（独立进程运行：Docker 中作为单独 service/worker 副本）。
 * 职责：消费 queues.ts 定义的队列；每个处理器只负责业务编排，重试/并发由 Worker 配置控制。
 */

/** 各队列处理器的函数签名（Worker 内部实现时按此签名编写，便于单测直接调用）。 */
export type KnowledgeIngestHandler = (job: KnowledgeIngestJob) => Promise<void>;
export type PreferenceExtractHandler = (job: PreferenceExtractJob) => Promise<void>;
export type AsrFileTaskHandler = (job: AsrFileTaskJob) => Promise<void>;

/** 启动知识库灌库 Worker：调用 knowledgeBase.ingest，记录成功/失败统计，失败抛错交由 BullMQ 重试。 */
export const startKnowledgeIngestWorker = (deps: {
  redisUrl: string;
  knowledgeBase: KnowledgeBase;
  /** 并发数，默认 1（embedding 有 RPM 限制） */
  concurrency?: number;
}): unknown => {
  throw new Error("Not implemented: startKnowledgeIngestWorker", { cause: deps });
};

/** 启动偏好抽取 Worker：读取会话最近消息 → preferences.extractFromConversation → merge。 */
export const startPreferenceExtractWorker = (deps: {
  redisUrl: string;
  preferences: UserPreferenceStore;
  concurrency?: number;
}): unknown => {
  throw new Error("Not implemented: startPreferenceExtractWorker", { cause: deps });
};

/** 启动长音频轮询 Worker：describeFileTask → done 时把识别文本写回会话并通知前端；未完成则延迟重投（有最大次数上限）。 */
export const startAsrFileTaskWorker = (deps: {
  redisUrl: string;
  asr: TencentAsrClient;
  concurrency?: number;
}): unknown => {
  throw new Error("Not implemented: startAsrFileTaskWorker", { cause: deps });
};

/** Worker 优雅关闭：收到 SIGTERM 时停止接收新任务并等待在途任务完成（Docker 滚动发布不丢任务）。 */
export const gracefulShutdown = async (workers: unknown[]): Promise<void> => {
  throw new Error("Not implemented: gracefulShutdown", { cause: workers });
};
