import { chunkDocument } from "./chunker";
import { hybridSearch } from "./hybrid-search";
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
      store: Pick<PgVectorStore, "upsert" | "similaritySearch" | "keywordSearch">;
      minSimilarity?: number;
      // 可选的精排器只返回按相关性排列的块编号，原文仍取自可信候选集。
      rerank?: (question: string, hits: RetrievalResult[]) => Promise<string[]>;
      embeddings: EmbeddingProvider;
    }
  ) {}

  /**
   * 灌库：文档 → 切块 → 批量向量化 → upsert。
   * 实现步骤：
   * 先准备好新版向量，再在一个事务内删旧写新。
   */
  async ingest(documents: KnowledgeDocument[]): Promise<{
    documents: number;
    chunks: number;
    failedDocumentIds: string[];
  }> {
    const failedDocumentIds: string[] = [];
    let chunks = 0;
    for (const doc of documents) {
      try {
        const parts = chunkDocument(doc);
        if (!parts.length || !doc.id.trim() || !doc.source.trim())
          throw new Error("缺少规则正文或来源");
        // 把标题一起编码，单独一句“由客服审核”也能保留“退款”的主题。
        const vectors = await this.deps.embeddings.embedBatch(
          parts.map((c) => c.title + "\n" + c.text)
        );
        await this.deps.store.upsert(parts, vectors, doc.id);
        chunks += parts.length;
      } catch {
        failedDocumentIds.push(doc.id);
      } // 一篇失败不阻塞其余文档。
    }
    return { documents: documents.length - failedDocumentIds.length, chunks, failedDocumentIds };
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
    requireVector?: boolean;
  }): Promise<RetrievalResult[]> {
    const query = Array.from(params.question.trim()).slice(0, 200).join("");
    const topK = params.topK ?? 4;
    if (!query || !Number.isSafeInteger(topK) || topK < 1) return [];
    // 向量服务断线时仍能查原文。空数组明确表示跳过该路，不伪造一个向量。
    const queryEmbedding = await this.deps.embeddings.embed(query).catch(() => []);
    const { store, rerank, minSimilarity } = this.deps;
    // 默认只能访问公开规则，历史版本由可信业务层指定，不能由用户消息选库。
    const source = params.source ?? "manual:public";
    const hits = await hybridSearch({
      ...params,
      source,
      query,
      queryEmbedding,
      store,
      minSimilarity,
      topK: rerank ? topK * 3 : topK
    });
    if (!rerank || !hits.length) return hits;
    // 按 ID 找回原文，避免模型改写金额。精排服务异常时保留原有融合顺序。
    const ids = await rerank(query, hits).catch(() => hits.map((hit) => hit.chunk.id));
    const byId = new Map(hits.map((hit) => [hit.chunk.id, hit]));
    return [...new Set(ids)].flatMap((id) => byId.get(id) ?? []).slice(0, topK);
  }

  /**
   * 把检索结果渲染为注入上下文的中文文本。
   * 格式建议：逐块输出「【规则来源：标题】正文」。回答约束由对话层单独提供。
   * 无命中时返回空字符串（调用方应转为「不知道就转人工」而不是自由发挥）。
   */
  buildContextText(results: RetrievalResult[]): string {
    // 只给模型看可引用的原文，不把检索得分当作退款概率。
    return results
      .map(({ chunk }) => "【规则来源：" + chunk.title + " · " + chunk.id + "】" + chunk.text)
      .join("\n");
  }
}
