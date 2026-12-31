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
