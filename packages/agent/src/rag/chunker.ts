import type { KnowledgeChunk, KnowledgeDocument } from "./types";

/**
 * 文档切分器（第3周：知识库构建第一步）。
 * 目标：把规则长文切成语义完整、长度适中的块，块间保留重叠避免切断规则条件。
 */

export type ChunkOptions = {
  /** 目标块长（字符数，中文场景按字近似），默认 400 */
  chunkSize?: number;
  /** 相邻块重叠字符数，默认 60 */
  overlap?: number;
};

/**
 * 切分策略：
 * 1. 先按 Markdown 标题/空行切成自然段（规则文档通常条款分明）。
 * 2. 逐段贪心合并到 chunkSize；单段超长则按句号/分号硬切。
 * 3. 相邻块保留 overlap 重叠（取前一块末尾 N 字符拼到下一块开头）。
 * 4. 为每块生成 KnowledgeChunk（id=`${documentId}#${index}`，冗余 title/source/tags）。
 */
export const chunkDocument = (
  document: KnowledgeDocument,
  options?: ChunkOptions
): KnowledgeChunk[] => {
  throw new Error("Not implemented: chunkDocument", { cause: { document, options } });
};
