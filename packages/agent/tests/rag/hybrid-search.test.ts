import { describe, it } from "vitest";

/**
 * RAG 检索单元测试骨架（第3周）。
 * RRF 融合为纯函数可直接测；pgvector 用集成测试（本地 Docker Postgres + pgvector）单独跑。
 */
describe("RAG（知识库与混合检索）", () => {
  it.todo("chunkDocument：按段落切分，块长不超标，重叠字符正确，chunk id 连续");

  it.todo("chunkDocument：超长单段按句号硬切，空文档返回空数组");

  it.todo("reciprocalRankFusion：两腿都命中的 chunk 得分更高且 matchedBy=both");

  it.todo("reciprocalRankFusion：同分按向量腿排名稳定排序，topK 截断正确");

  it.todo("hybridSearch：向量/关键词任一门路异常时另一门路仍可返回（容错）");

  it.todo("KnowledgeBase.ingest：重灌同文档先删旧块，失败文档进入 failedDocumentIds");

  it.todo("buildContextText：包含规则来源标题；无命中返回空字符串");
});
