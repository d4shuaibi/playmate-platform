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

  async checkConnection(): Promise<{ database: string; user: string; similarity: number }> {
    const result = await this.pool.query<{
      database: string;
      db_user: string;
      similarity: number;
    }>(
      "SELECT current_database() AS database, current_user AS db_user, 1 - ('[1,0]'::vector <=> '[1,0]'::vector) AS similarity"
    );
    const row = result.rows[0];
    if (!row) throw new Error("Database check returned no row");
    return { database: row.database, user: row.db_user, similarity: row.similarity };
  }
  /**
   * 初始化：CREATE EXTENSION IF NOT EXISTS vector；建表、建 HNSW/GIN 索引。
   * 幂等可重复执行；dimensions 与既有表不一致时直接抛错（需要人工迁移）。
   */
  private get table() {
    const name = this.options?.tableName ?? "knowledge_chunks";
    // SQL 参数只能替换值。表名要单独限制字符，避免拼出额外语句。
    if (!/^[a-z_][a-z0-9_]{0,39}$/.test(name)) throw new Error("知识表名无效");
    return name;
  }

  private vector(values: number[]) {
    // 零向量没有方向，不能参与余弦检索。
    if (
      values.length !== (this.options?.dimensions ?? 1024) ||
      !values.every(Number.isFinite) ||
      !values.some(Boolean)
    )
      throw new Error("向量无效");
    return JSON.stringify(values);
  }

  async init() {
    const t = this.table;
    const dim = this.options?.dimensions ?? 1024;
    if (!Number.isInteger(dim) || dim < 1 || dim > 2000) throw new Error("向量维度超出 HNSW 范围");
    await this.pool.query("CREATE EXTENSION IF NOT EXISTS vector");
    await this.pool.query(`CREATE TABLE IF NOT EXISTS ${t} (
      id text primary key, document_id text not null, chunk_index int not null,
      title text not null, source text not null, tags jsonb not null, text text not null,
      embedding vector(${dim}) not null, updated_at bigint not null)`);
    // IF NOT EXISTS 不会更改旧表结构。换模型后要确认旧表能否继续使用。
    const result = await this.pool.query(
      "SELECT atttypmod FROM pg_attribute WHERE attrelid=$1::regclass AND attname='embedding'",
      [t]
    );
    if (result.rows[0]?.atttypmod !== dim) throw new Error("旧表向量维度不匹配，请重新建库");
    // 这就是课堂里的多层邻居网。查询的距离算子也必须用余弦距离。
    await this.pool.query(
      `CREATE INDEX IF NOT EXISTS ${t}_ann ON ${t} USING hnsw (embedding vector_cosine_ops)`
    );
    await this.pool.query(`CREATE INDEX IF NOT EXISTS ${t}_doc ON ${t}(document_id)`);
    await this.pool.query(
      `CREATE INDEX IF NOT EXISTS ${t}_words ON ${t} USING gin(to_tsvector('simple',title||' '||text))`
    );
  }

  // 提供 documentId 时整篇替换，普通 upsert 则只更新指定块。
  async upsert(chunks: KnowledgeChunk[], embeddings: number[][], documentId?: string) {
    return this.write(chunks, embeddings, documentId ? [documentId] : []);
  }

  async replaceCatalog(chunks: KnowledgeChunk[], embeddings: number[][], retained: string[] = []) {
    return this.write(
      chunks,
      embeddings,
      [...new Set(chunks.map((c) => c.documentId))].sort(),
      true,
      retained
    );
  }

  private async write(
    chunks: KnowledgeChunk[],
    embeddings: number[][],
    ids: string[],
    catalog = false,
    retained: string[] = []
  ) {
    if (chunks.length !== embeddings.length) throw new Error("条款与向量数量不一致");
    const db = await this.pool.connect(); // 事务内所有语句必须走同一个数据库连接。
    try {
      await db.query("BEGIN");
      if (catalog) {
        // 只清理上次由本入口管理的编号，不能误删其他来源和另行导入的资料。
        await db.query("CREATE TABLE IF NOT EXISTS agent_catalog_ids (id text primary key)");
        const old = await db.query<{ id: string }>("SELECT id FROM agent_catalog_ids");
        await db.query("DELETE FROM agent_catalog_ids");
        await db.query("INSERT INTO agent_catalog_ids SELECT unnest($1::text[])", [
          [...ids, ...retained]
        ]);
        ids = [
          ...new Set([...ids, ...old.rows.map((r) => r.id).filter((id) => !retained.includes(id))])
        ].sort();
      }
      for (const documentId of ids) {
        // 同一篇文档并发重建时排队，避免两次导入互相留下尾块。
        await db.query("SELECT pg_advisory_xact_lock(hashtext($1))", [documentId]);
        await db.query(`DELETE FROM ${this.table} WHERE document_id=$1`, [documentId]);
      }
      for (const [i, c] of chunks.entries()) {
        await db.query(
          `INSERT INTO ${this.table}
          (id,document_id,chunk_index,title,source,tags,text,embedding,updated_at)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
          ON CONFLICT(id) DO UPDATE SET title=excluded.title, source=excluded.source,
          tags=excluded.tags,text=excluded.text,embedding=excluded.embedding,updated_at=excluded.updated_at`,
          [
            c.id,
            c.documentId,
            c.index,
            c.title,
            c.source,
            JSON.stringify(c.tags),
            c.text,
            this.vector(embeddings[i]),
            Date.now()
          ]
        );
      }
      await db.query("COMMIT"); // 所有新块写完，读者才看到新版。
    } catch (error) {
      await db.query("ROLLBACK"); // 即使最后一块写失败，原来的整篇规则也还在。
      throw error;
    } finally {
      db.release();
    }
  }

  // 两种查法共用来源和标签过滤。调用者只能传值，SQL 片段来自下方固定写法。
  private async search(
    scope: Scope,
    value: string | string[],
    score: string,
    condition: string,
    order: string
  ): Promise<VectorSearchHit[]> {
    const result = await this.pool.query(
      `SELECT id,document_id AS "documentId",chunk_index AS index,
      title,source,tags,text, ${score} AS score FROM ${this.table}
      WHERE ($2::text IS NULL OR source=$2) AND tags @> $3::jsonb AND (${condition})
      ORDER BY ${order} LIMIT $4`,
      [value, scope.source ?? null, JSON.stringify(scope.tags ?? []), scope.topK]
    );
    return result.rows.map(({ score, ...chunk }) => ({
      chunk: chunk as KnowledgeChunk,
      score: Number(score)
    }));
  }

  similaritySearch(params: Scope & { embedding: number[] }) {
    // 距离小的排前面。返回给程序时换成相似度，方便用“大于阈值”筛选。
    return this.search(
      params,
      this.vector(params.embedding),
      "1-(embedding <=> $1::vector)",
      "true",
      "embedding <=> $1::vector"
    );
  }

  async keywordSearch(params: Scope & { query: string }) {
    // 中文通常没有空格。分词后用字面子串匹配，百分号也只代表百分号。
    const words = [...new Intl.Segmenter("zh", { granularity: "word" }).segment(params.query)];
    const terms = [
      ...new Set(
        words
          .filter((w) => w.isWordLike && w.segment.length >= 2 && !stop.has(w.segment))
          .map((w) => w.segment)
      )
    ];
    if (!terms.length) return [];
    // GIN 索引可以匹配英文等完整词；中文分词和数据库分词不一致时，补查字面子串。
    const hits = "FROM unnest($1::text[]) w WHERE strpos(lower(title||' '||text),lower(w))>0";
    const exact =
      "to_tsvector('simple',title||' '||text) @@ plainto_tsquery('simple',array_to_string($1::text[],' '))";
    // 同一个词在一段里出现十次，仍只投一票。标题命中再多给一票。
    return this.search(
      params,
      terms,
      `COALESCE((SELECT sum(CASE WHEN strpos(lower(title),lower(w))>0 THEN 2 ELSE 1 END) ${hits}),1)`,
      `${exact} OR EXISTS(SELECT 1 ${hits})`,
      "score DESC,id"
    );
  }

  async deleteByDocumentId(id: string) {
    await this.upsert([], [], id);
  }

  async count() {
    const result = await this.pool.query(`SELECT count(*) FROM ${this.table}`);
    return Number(result.rows[0].count);
  }
}

type Scope = { topK: number; source?: string; tags?: string[] };
const stop = new Set([
  "什么",
  "怎么",
  "可以",
  "是否",
  "这个",
  "那个",
  "我们",
  "如何",
  "请问",
  "一个",
  "需要",
  "能否"
]);
