import { validateProbe } from "./probe-error";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { Pool } from "pg";
import { z } from "zod";
import { loadAgentEnv } from "../config/env";
import { DeepSeekProvider } from "../llm/deepseek.provider";
import { chunkDocument } from "../rag/chunker";
import { createEmbeddings } from "../rag/service";
import { PgVectorStore } from "../rag/pgvector-store";

// 只读取随版本发布的资料，浏览器不能指定文件路径、SQL 或模型地址。
async function catalog() {
  const path = existsSync(resolve(process.cwd(), "knowledge/landong.json"))
    ? resolve(process.cwd(), "knowledge/landong.json")
    : resolve(__dirname, "../../knowledge/landong.json");
  const text = z.string().trim().min(1);
  const docs = z
    .array(
      z.object({
        id: text,
        title: text,
        content: text,
        source: text,
        tags: z.array(text),
        updatedAt: z.number()
      })
    )
    .min(1)
    .parse(JSON.parse(await readFile(path, "utf8")));
  if (new Set(docs.map((d) => d.id)).size !== docs.length) throw Error("duplicate id");
  return docs;
}

// 诊断使用短连接，不打开客户会话，也不会触发写表或模型消费。
export async function inspectAgent() {
  const bundled = await catalog()
    .then((d) => d.length)
    .catch(() => null);
  const status = {
    bundled,
    database: false,
    vector: false,
    documents: null as number | null,
    chunks: null as number | null
  };
  const url = loadAgentEnv().pgvectorUrl;
  if (!url) return status;
  const pool = new Pool({
    connectionString: url,
    max: 1,
    connectionTimeoutMillis: 3000,
    statement_timeout: 5000
  });
  try {
    await pool.query("SELECT 1");
    status.database = true;
    const probe = await new PgVectorStore(pool).checkConnection();
    status.vector = Number(probe.similarity) === 1;
    const result = await pool.query(
      "SELECT count(*) AS chunks, count(distinct document_id) AS documents FROM knowledge_chunks"
    );
    status.documents = Number(result.rows[0].documents);
    status.chunks = Number(result.rows[0].chunks);
  } catch {
    // 保留已通过的检查。表不存在或无读取权限时，数量未知，不能显示为零。
  } finally {
    await pool.end();
  }
  return status;
}

export async function probeModel(target: "deepseek" | "embedding") {
  const start = Date.now();
  if (target === "deepseek") {
    const { deepseek } = loadAgentEnv();
    validateProbe(deepseek.apiKey, deepseek.baseUrl, deepseek.model);
    const llm = new DeepSeekProvider(deepseek);
    const result = await llm.chat({
      messages: [{ role: "user", content: "请只回复 OK" }],
      signal: AbortSignal.timeout(20000)
    });
    if (!result.text.trim() || result.finishReason !== "stop") throw Error("invalid response");
    return { model: llm.model, ms: Date.now() - start };
  }
  const dim = Number(process.env.AGENT_EMBEDDING_DIMENSIONS ?? 1024);
  if (!Number.isInteger(dim) || dim < 1 || dim > 2000) throw Error("bad dimensions");
  const { embeddings, model, embeddingKey, baseUrl } = createEmbeddings();
  validateProbe(embeddingKey, baseUrl, model);
  // 手动检测只发一次，直接显示首次失败原因，正常业务继续使用重试策略。
  const [vector] = await embeddings.embedBatch(["客服知识库连接检测"], 0);
  return { model, dimensions: vector.length, ms: Date.now() - start };
}

// 导入账号可单独配置。核对连接目标，避免把知识写进另一个库却在当前库显示成功。
export async function publishCatalog() {
  const docs = await catalog();
  const read = loadAgentEnv().pgvectorUrl;
  const write = process.env.PGVECTOR_IMPORT_URL || read;
  const target = (v: string) => {
    const u = new URL(v);
    return [u.hostname, u.port || "5432", u.pathname].join("/");
  };
  if (!read || target(read) !== target(write)) throw Error("unexpected database");
  const { embeddings, dimensions } = createEmbeddings();
  const chunks = docs.flatMap((d) => chunkDocument(d));
  if (new Set(chunks.map((c) => c.documentId)).size !== docs.length) throw Error("empty rule");
  const pool = new Pool({
    connectionString: write,
    max: 2,
    connectionTimeoutMillis: 4000,
    statement_timeout: 10000
  });
  try {
    const db = await pool.connect();
    try {
      // 所有云托管副本共用这把锁。先拿锁再调用付费接口，防止并发导入重复计费。
      const lock = await db.query("SELECT pg_try_advisory_lock(74195061) AS acquired");
      if (!lock.rows[0].acquired) return { busy: true };
      const store = new PgVectorStore(pool, { dimensions });
      await store.init();
      // 百炼每批最多十条。全部向量准备好再开事务，任何一批失败都保留旧知识。
      const vectors = await embeddings.embedBatch(chunks.map((c) => c.title + "\n" + c.text));
      await store.replaceCatalog(chunks, vectors);
      return { busy: false, documents: docs.length, chunks: chunks.length };
    } finally {
      // 锁属于数据库会话，销毁连接确保异常路径也会释放。
      db.release(true);
    }
  } finally {
    await pool.end();
  }
}
