import { it, expect, vi, afterEach } from "vitest";
import { chunkDocument } from "../../src/rag/chunker";
import { KnowledgeBase } from "../../src/rag/knowledge-base";
import { QwenEmbeddingProvider } from "../../src/rag/embeddings";
import { reciprocalRankFusion, hybridSearch } from "../../src/rag/hybrid-search";
import { AgentRuntime } from "../../src/runtime/agent-loop";
import { ToolRegistry } from "../../src/tools/registry";
import type { LLMProvider } from "../../src/llm/types";
import type { ToolContext } from "../../src/tools/types";

const doc = {
  id: "d",
  title: "退款",
  source: "manual:public",
  content: "请联系人工客服核实。",
  tags: ["refund"],
  updatedAt: 1
};
const hit = (id: string) => ({ chunk: chunkDocument({ ...doc, id })[0], score: 0.9 });
const search = { query: "退款", queryEmbedding: [1], topK: 2 };
function fixture() {
  const store = {
    similaritySearch: vi.fn(async () => [hit("a")]),
    keywordSearch: vi.fn(async () => [hit("b")]),
    upsert: vi.fn()
  };
  const embeddings = {
    dimensions: 1,
    embed: vi.fn(async () => [1]),
    embedBatch: vi.fn(async () => [[1]])
  };
  return { store, embeddings };
}

it("长文切分保留重叠、来源和连续编号", () => {
  const parts = chunkDocument({ ...doc, content: "甲乙丙丁戊己庚" }, { chunkSize: 4, overlap: 1 });
  expect(parts.map((c) => [c.id, c.text])).toEqual([
    ["d#0", "甲乙丙丁"],
    ["d#1", "丁戊己庚"]
  ]);
});
it("优先句末、跳过留白、拒绝死循环", () => {
  expect(chunkDocument({ ...doc, content: "甲乙。丙丁戊" }, { chunkSize: 4 })[0].text).toBe(
    "甲乙。"
  );
  expect(chunkDocument({ ...doc, content: "  " })).toEqual([]);
  expect(() => chunkDocument(doc, { chunkSize: 2, overlap: 2 })).toThrow();
});
it("两路都找到 b 时它排第一，同路重复只算一次", () => {
  const hits = reciprocalRankFusion({
    vectorHits: [hit("a"), hit("a"), hit("b")],
    keywordHits: [hit("b")],
    topK: 1
  });
  expect(hits).toHaveLength(1);
  expect(hits[0]).toMatchObject({ matchedBy: "both", score: 1 / 61 + 1 / 62 });
});
it("同分时向量在前", async () => {
  expect(
    (await hybridSearch({ ...search, store: fixture().store })).map((h) => h.chunk.documentId)
  ).toEqual(["a", "b"]);
});
it.each(["keywordSearch", "similaritySearch"] as const)("单路 %s 断线仍可检索", async (key) => {
  const { store } = fixture();
  store[key].mockRejectedValue(new Error());
  expect(await hybridSearch({ ...search, store })).toHaveLength(1);
});
it("入库失败保留旧版，不影响下一篇", async () => {
  const deps = fixture();
  deps.embeddings.embedBatch.mockRejectedValueOnce(new Error());
  const base = new KnowledgeBase(deps);
  expect(await base.ingest([doc, { ...doc, id: "next" }])).toEqual({
    documents: 1,
    chunks: 1,
    failedDocumentIds: ["d"]
  });
  expect(deps.store.upsert).toHaveBeenCalledTimes(1);
  expect(deps.store.upsert.mock.calls[0][2]).toBe("next");
});
it("精排只能选择候选中的原文，不能发明引用", async () => {
  const base = new KnowledgeBase({ ...fixture(), rerank: async () => ["fake", "b#0", "b#0"] });
  expect(base.buildContextText([])).toBe("");
  const hits = await base.retrieve({ question: "能退吗" });
  expect(hits).toHaveLength(1);
  expect(base.buildContextText(hits)).toContain("退款 · b#0");
});
afterEach(() => vi.unstubAllGlobals());
it("按接口 index 还原顺序，拒绝全零向量", async () => {
  const provider = new QwenEmbeddingProvider({
    apiKey: "test",
    baseUrl: "https://example.invalid",
    model: "model",
    dimensions: 1
  });
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          data: [
            { index: 1, embedding: [2] },
            { index: 0, embedding: [1] }
          ]
        })
      )
      .mockResolvedValueOnce(Response.json({ data: [{ index: 0, embedding: [0] }] }))
  );
  expect(await provider.embedBatch(["甲", "乙"])).toEqual([[1], [2]]);
  await expect(provider.embed("空")).rejects.toThrow();
});
it("真实循环只给当轮模型提供规则；缺少依据时流式直接转人工", async () => {
  const deps = fixture();
  const chat = vi.fn(async () => ({ text: "请核实", toolCalls: [], finishReason: "stop" }));
  const runtime = new AgentRuntime({
    knowledgeBase: new KnowledgeBase(deps),
    llm: { chat } as unknown as LLMProvider,
    tools: new ToolRegistry(),
    env: { timeoutMs: 5000, maxSteps: 2, historyLimit: 0 }
  });
  const context: ToolContext = { userId: "u", sessionId: "s", role: "user", callId: "c" };
  const options = { messages: [{ role: "user" as const, content: "能退吗" }] };
  const result = await runtime.run(options, context);
  expect(JSON.stringify(chat.mock.calls)).toContain(doc.content);
  expect(JSON.stringify(result.messages)).not.toContain(doc.content);
  deps.store.keywordSearch.mockResolvedValue([]);
  deps.store.similaritySearch.mockResolvedValue([{ ...hit("x"), score: 0.01 }]);
  const events = [];
  for await (const e of runtime.runStream(options, context)) events.push(e);
  expect(JSON.stringify(events)).toContain("人工客服");
  expect(chat).toHaveBeenCalledTimes(1);
});

it("两路都失败时不给出编造的答案", async () => {
  const { store } = fixture();
  store.keywordSearch.mockRejectedValue(new Error());
  store.similaritySearch.mockRejectedValue(new Error());
  await expect(hybridSearch({ ...search, store })).rejects.toThrow("不可用");
});

it("向量服务不可用时仍查公开条款，旧版由业务端指定", async () => {
  const deps = fixture();
  deps.embeddings.embed.mockRejectedValue(new Error());
  const base = new KnowledgeBase(deps);
  const hits = await base.retrieve({ question: "退款" });
  expect(hits[0].matchedBy).toBe("keyword");
  expect(deps.store.similaritySearch).not.toHaveBeenCalled();
  expect(deps.store.keywordSearch).toHaveBeenCalledWith(
    expect.objectContaining({ source: "manual:public" })
  );
  await base.retrieve({ question: "退款", source: "policy:2025" });
  expect(deps.store.keywordSearch).toHaveBeenLastCalledWith(
    expect.objectContaining({ source: "policy:2025" })
  );
});
it("strict mode rejects missing or failed vector search", async () => {
  const { store } = fixture();
  await expect(
    hybridSearch({
      ...search,
      store,
      queryEmbedding: [],
      requireVector: true
    })
  ).rejects.toThrow("Vector search unavailable");
  store.similaritySearch.mockRejectedValueOnce(new Error("offline"));
  await expect(hybridSearch({ ...search, store, requireVector: true })).rejects.toThrow(
    "Vector search unavailable"
  );
});
it("strict results exclude keyword-only hits", async () => {
  const { store } = fixture();
  const hits = await hybridSearch({ ...search, store, requireVector: true });
  expect(hits.length).toBeGreaterThan(0);
  expect(hits.every((hit) => hit.matchedBy !== "keyword")).toBe(true);
  store.similaritySearch.mockResolvedValueOnce([]);
  await expect(hybridSearch({ ...search, store, requireVector: true })).resolves.toEqual([]);
});
