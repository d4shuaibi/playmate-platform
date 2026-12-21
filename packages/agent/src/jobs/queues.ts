import type { KnowledgeDocument } from "../rag/types";

/**
 * BullMQ 异步任务定义（第7周部署配套；第3周知识库灌库、第5周长音频识别也复用）。
 * 队列清单：
 * - knowledge-ingest：知识库文档灌库（切块 + embedding + upsert，耗时操作不阻塞对话）。
 * - preference-extract：每轮对话后的用户偏好抽取。
 * - asr-file-task：长音频识别结果轮询。
 * - eval-run：离线评测任务（避免在 Web 请求里跑评测）。
 */

/** 队列名常量（Worker 与 Producer 共用，禁止散落字符串）。 */
export const QUEUE_NAMES = {
  knowledgeIngest: "agent:knowledge-ingest",
  preferenceExtract: "agent:preference-extract",
  asrFileTask: "agent:asr-file-task",
  evalRun: "agent:eval-run"
} as const;

/** knowledge-ingest 任务载荷。 */
export type KnowledgeIngestJob = {
  documents: KnowledgeDocument[];
  /** 触发人（admin 用户 ID，审计用） */
  requestedBy: string;
};

/** preference-extract 任务载荷。 */
export type PreferenceExtractJob = {
  sessionId: string;
  userId: string;
};

/** asr-file-task 任务载荷。 */
export type AsrFileTaskJob = {
  taskId: string;
  sessionId: string;
  userId: string;
};

/** eval-run 任务载荷。 */
export type EvalRunJob = {
  datasetPath: string;
  models: string[];
  requestedBy: string;
};

/** 创建全部 Queue 实例（Producer 侧；connection 复用 ioredis 配置，lazyConnect 由调用方管理）。 */
export const createAgentQueues = (redisUrl: string): Record<keyof typeof QUEUE_NAMES, unknown> => {
  throw new Error("Not implemented: createAgentQueues", { cause: redisUrl });
};

/** 统一的任务入队封装：设置 jobId（幂等去重）、重试次数、退避策略、失败保留策略。 */
export const enqueueJob = async (params: {
  queue: unknown;
  name: string;
  data: unknown;
  /** 幂等 jobId：如 `pref:{userId}:{sessionId}`，相同 ID 不重复入队 */
  jobId?: string;
}): Promise<void> => {
  throw new Error("Not implemented: enqueueJob", { cause: params });
};
