import type { PgVectorStore } from "./pgvector-store";
import type { RetrievalResult, VectorSearchHit } from "./types";

/**
 * 混合检索（第3周：向量检索 + 关键词检索 + RRF 融合）。
 * 为什么需要混合：向量检索擅长语义泛化（「输了能赔吗」→ 赔付规则），
 * 关键词检索擅长精确词（订单号、「全额退款」等术语/数字），RRF 让两者互补。
 */

/**
 * Reciprocal Rank Fusion：score = Σ 1 / (k + rank)，k 默认 60。
 * 输入两组各自排序的命中列表，输出按融合分排序的 RetrievalResult。
 * 同一 chunk 两腿都命中时 matchedBy=both，score 为两分之和。
 */
export const reciprocalRankFusion = (params: {
  vectorHits: VectorSearchHit[];
  keywordHits: VectorSearchHit[];
  topK: number;
  k?: number;
}): RetrievalResult[] => {
  throw new Error("Not implemented: reciprocalRankFusion", { cause: params });
};

/**
 * 混合检索入口：并行执行向量检索与关键词检索，再 RRF 融合。
 * 实现步骤：
 * 1. query 先过安全清洗（去除注入性指令不影响检索，但避免无意义长文本，截断至 200 字）。
 * 2. 向量腿需要 embedding（由 knowledge-base 调用方算好传入，避免本函数依赖 EmbeddingProvider）。
 * 3. 两腿各取 topK*2，融合后取 topK。
 */
export const hybridSearch = async (params: {
  store: PgVectorStore;
  query: string;
  queryEmbedding: number[];
  topK: number;
  source?: string;
  tags?: string[];
}): Promise<RetrievalResult[]> => {
  throw new Error("Not implemented: hybridSearch", { cause: params });
};
