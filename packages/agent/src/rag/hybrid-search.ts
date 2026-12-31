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
  const { vectorHits, keywordHits, k = 60, topK } = params;
  const merged = new Map<string, RetrievalResult>();
  function add(hits: VectorSearchHit[], channel: "keyword" | "vector") {
    const seen = new Set<string>(); // 一条规则在同一路最多得一次分。
    for (const { chunk } of hits) {
      if (seen.has(chunk.id)) continue;
      seen.add(chunk.id);
      // 第一名是 1。k 越大，第一名相对第二名的优势越小。
      const points = 1 / (k + seen.size);
      const previous = merged.get(chunk.id);
      // 关键词分和余弦相似度的单位不同，所以只加名次换来的分。
      merged.set(chunk.id, {
        chunk,
        score: (previous?.score ?? 0) + points,
        matchedBy: previous ? "both" : channel
      });
    }
  }
  add(vectorHits, "vector"); // 稳定排序遇到同分时，沿用向量名单的顺序。
  add(keywordHits, "keyword");
  return [...merged.values()].sort((a, b) => b.score - a.score).slice(0, topK);
};

/**
 * 混合检索入口：并行执行向量检索与关键词检索，再 RRF 融合。
 * 实现步骤：
 * 1. query 先过安全清洗（去除注入性指令不影响检索，但避免无意义长文本，截断至 200 字）。
 * 2. 向量腿需要 embedding（由 knowledge-base 调用方算好传入，避免本函数依赖 EmbeddingProvider）。
 * 3. 两腿各取 topK*2，融合后取 topK。
 */
export const hybridSearch = async (params: {
  store: Pick<PgVectorStore, "similaritySearch" | "keywordSearch">;
  minSimilarity?: number;
  query: string;
  queryEmbedding: number[];
  topK: number;
  source?: string;
  tags?: string[];
  requireVector?: boolean;
}): Promise<RetrievalResult[]> => {
  const { store, source, tags, topK, queryEmbedding } = params;
  const query = Array.from(params.query.trim()).slice(0, 200).join("");
  if (!query || topK <= 0) return [];
  const scope = { source, tags, topK: topK * 2 }; // 两路必须查同一范围，否则可能混入旧版条款。
  const [vectors, keywords] = await Promise.allSettled([
    queryEmbedding.length
      ? store.similaritySearch({ ...scope, embedding: queryEmbedding })
      : Promise.resolve([]),
    store.keywordSearch({ ...scope, query })
  ]);
  if (params.requireVector && (!queryEmbedding.length || vectors.status === "rejected"))
    throw new Error("Vector search unavailable");
  if (keywords.status === "rejected" && (vectors.status === "rejected" || !queryEmbedding.length))
    throw new Error("规则检索暂不可用");
  // 相关性门槛在融合前检查。就算第一名与问题毫不相关，RRF 也照样给它第一名的分。
  const vectorHits =
    vectors.status === "fulfilled"
      ? vectors.value.filter((hit) => hit.score >= (params.minSimilarity ?? 0.55))
      : [];
  const keywordHits = keywords.status === "fulfilled" ? keywords.value : [];
  const results = reciprocalRankFusion({
    vectorHits,
    keywordHits,
    topK: params.requireVector ? topK * 2 : topK
  });
  return params.requireVector
    ? results.filter((hit) => hit.matchedBy !== "keyword").slice(0, topK)
    : results;
};
