import type { EmbeddingProvider } from "./embeddings";
import type { PgVectorStore } from "./pgvector-store";
import type { KnowledgeDocument, RetrievalResult } from "./types";

/**
 * 陪玩服务规则知识库（第3周：RAG 对外门面）。
 * 内容：服务总则、派单规则、结单与验收、退款/售后政策、打手入驻与考核、FAQ。
 * 使用方式：
 * - 冷启动/规则更新时调用 ingest()（可挂 BullMQ 异步任务，见 jobs/queues.ts）；
 * - Agent 每轮对话按需调用 retrieve()，把命中的规则块注入 system/context，回答必须基于规则原文。
 */
export class KnowledgeBase {
  constructor(
    private readonly deps: {
      store: PgVectorStore;
      embeddings: EmbeddingProvider;
    }
  ) {}

  /**
   * 灌库：文档 → 切块 → 批量向量化 → upsert。
   * 实现步骤：
   * 1. 对每篇文档先 deleteByDocumentId（幂等重灌，避免旧块残留）。
   * 2. chunkDocument 切块；embedBatch 计算向量；store.upsert 写入。
   * 3. 返回处理统计（文档数/块数/耗时/失败列表），失败文档不影响其他文档。
   */
  async ingest(documents: KnowledgeDocument[]): Promise<{
    documents: number;
    chunks: number;
    failedDocumentIds: string[];
  }> {
    throw new Error("Not implemented: KnowledgeBase.ingest", { cause: documents });
  }

  /**
   * 检索与当前问题相关的规则。
   * 实现步骤：
   * 1. embeddings.embed(question) 得到查询向量。
   * 2. hybridSearch 融合检索，默认 topK=4。
   * 3. 低分过滤（score 低于阈值的块丢弃，避免把无关规则塞给模型误导回答）。
   */
  async retrieve(params: {
    question: string;
    topK?: number;
    source?: string;
    tags?: string[];
  }): Promise<RetrievalResult[]> {
    throw new Error("Not implemented: KnowledgeBase.retrieve", { cause: params });
  }

  /**
   * 把检索结果渲染为注入上下文的中文文本。
   * 格式建议：逐块输出「【规则来源：标题】正文」，末尾声明
   * 「以上规则为平台官方规则，回答必须以规则为准；规则未覆盖的问题引导人工客服」。
   * 无命中时返回空字符串（调用方应转为「不知道就转人工」而不是自由发挥）。
   */
  buildContextText(results: RetrievalResult[]): string {
    throw new Error("Not implemented: KnowledgeBase.buildContextText", { cause: results });
  }
}
