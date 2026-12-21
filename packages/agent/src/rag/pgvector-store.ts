import type { KnowledgeChunk, VectorSearchHit } from "./types";

/**
 * PostgreSQL + pgvector 向量存储（第3周）。
 * 表结构建议（初始化时创建）：
 *   knowledge_chunks(
 *     id TEXT PRIMARY KEY,            -- `${documentId}#${index}`
 *     document_id TEXT NOT NULL,
 *     chunk_index INT NOT NULL,
 *     title TEXT, source TEXT, tags JSONB,
 *     text TEXT NOT NULL,
 *     embedding VECTOR(1024) NOT NULL,
 *     updated_at BIGINT NOT NULL
 *   );
 *   索引：USING hnsw (embedding vector_cosine_ops)；document_id 普通索引；
 *   关键词检索：to_tsvector('simple', text) 的 GIN 索引（中文可用 simple 分词 + ILIKE 兜底）。
 */
export class PgVectorStore {
  constructor(
    /** pg.Pool 实例（integration 层注入） */
    private readonly pool: import("pg").Pool,
    private readonly options?: {
      /** 表名，默认 knowledge_chunks */
      tableName?: string;
      /** 向量维度，必须与 EmbeddingProvider.dimensions 一致 */
      dimensions?: number;
    }
  ) {}

  /**
   * 初始化：CREATE EXTENSION IF NOT EXISTS vector；建表、建 HNSW/GIN 索引。
   * 幂等可重复执行；dimensions 与既有表不一致时直接抛错（需要人工迁移）。
   */
  async init(): Promise<void> {
    throw new Error("Not implemented: PgVectorStore.init");
  }

  /**
   * 批量写入/覆盖 chunk。
   * 实现步骤：
   * 1. 开启事务；按 id 做 INSERT ... ON CONFLICT (id) DO UPDATE（幂等）。
   * 2. 向量参数序列化为 pgvector 字面量 `[0.1,0.2,...]`，用 $n 参数化防注入。
   * 3. 单批大小限制（如 100），分批提交，失败回滚。
   */
  async upsert(chunks: KnowledgeChunk[], embeddings: number[][]): Promise<void> {
    throw new Error("Not implemented: PgVectorStore.upsert", { cause: { chunks, embeddings } });
  }

  /**
   * 余弦相似度检索。
   * SQL 核心：`ORDER BY embedding <=> $1 LIMIT k`，得分 = 1 - (embedding <=> $1)。
   * 支持按 source/tags 过滤（售后场景只检索售后政策）。
   */
  async similaritySearch(params: {
    embedding: number[];
    topK: number;
    source?: string;
    tags?: string[];
  }): Promise<VectorSearchHit[]> {
    throw new Error("Not implemented: PgVectorStore.similaritySearch", { cause: params });
  }

  /** 关键词检索（混合检索的关键词腿）：tsvector 全文 + 标题加权，返回与向量腿同构的结果。 */
  async keywordSearch(params: {
    query: string;
    topK: number;
    source?: string;
    tags?: string[];
  }): Promise<VectorSearchHit[]> {
    throw new Error("Not implemented: PgVectorStore.keywordSearch", { cause: params });
  }

  /** 按文档 ID 删除其全部 chunk（文档更新/下架时先删后插，避免旧块残留）。 */
  async deleteByDocumentId(documentId: string): Promise<void> {
    throw new Error("Not implemented: PgVectorStore.deleteByDocumentId", { cause: documentId });
  }

  /** 统计 chunk 总数（健康检查与评测前自检用）。 */
  async count(): Promise<number> {
    throw new Error("Not implemented: PgVectorStore.count");
  }
}
