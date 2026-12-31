import { expect, it, vi } from "vitest";
import { PgVectorStore } from "../../src/rag/pgvector-store";
import type { Pool } from "pg";

it("checks the configured pool without initializing schema", async () => {
  const query = vi
    .fn()
    .mockResolvedValue({ rows: [{ database: "landong_agent", db_user: "reader", similarity: 1 }] });
  const store = new PgVectorStore({ query } as unknown as Pool);
  await expect(store.checkConnection()).resolves.toEqual({
    database: "landong_agent",
    user: "reader",
    similarity: 1
  });
  expect(query).toHaveBeenCalledOnce();
  expect(query).toHaveBeenCalledWith(expect.stringContaining("current_database()"));
  expect(query).toHaveBeenCalledWith(expect.stringContaining("current_user"));
  expect(query).toHaveBeenCalledWith(expect.stringContaining("<=>"));
});

it("rejects a missing result", async () => {
  const query = vi.fn().mockResolvedValue({ rows: [] });
  const store = new PgVectorStore({ query } as unknown as Pool);
  await expect(store.checkConnection()).rejects.toThrow("Database check returned no row");
});

it("整版导入写入失败时回滚，旧版资料和管理清单同时保留", async () => {
  const query = vi.fn(async (sql: string) => {
    if (sql.includes("INSERT INTO knowledge_chunks")) throw Error("disk full");
    return { rows: [] };
  });
  const db = { query, release: vi.fn() };
  const store = new PgVectorStore({ connect: async () => db } as unknown as Pool, {
    dimensions: 2
  });
  await expect(
    store.replaceCatalog(
      [
        {
          documentId: "d",
          id: "d#0",
          index: 0,
          source: "manual:public",
          title: "标题",
          tags: [],
          text: "正文"
        }
      ],
      [[1, 0]]
    )
  ).rejects.toThrow("disk full");
  const sql = query.mock.calls.map((c) => c[0]);
  expect(sql[0]).toBe("BEGIN");
  expect(sql.at(-1)).toBe("ROLLBACK");
  expect(sql).not.toContain("COMMIT");
  expect(db.release).toHaveBeenCalledOnce();
});
