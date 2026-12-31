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
  const size = options?.chunkSize ?? 400;
  // 小块也得留出新内容的位置，否则下一轮还是从同一个字开始。
  const overlap = options?.overlap ?? Math.min(60, Math.floor(size / 6));
  if (
    !Number.isSafeInteger(size) ||
    !Number.isSafeInteger(overlap) ||
    overlap < 0 ||
    size <= overlap
  )
    throw new RangeError("切块长度必须大于重叠长度，且重叠长度不能为负");

  // Array.from 让一个 emoji 的两个 UTF-16 单元留在一起。
  const chars = Array.from(document.content.trim());
  const chunks: KnowledgeChunk[] = [];
  for (let start = 0; start < chars.length; ) {
    // end 指向下一块的边界，slice 不会取到 end 本身。
    let end = Math.min(start + size, chars.length);
    if (end < chars.length) {
      // 优先在完整条款后停下。没有自然边界才找句号，最后才硬切。
      const window = chars.slice(start, end).join("");
      for (const separator of [/\n(?:\s*\n|(?=#))/gu, /[。！？；\n]/gu]) {
        const last = [...window.matchAll(separator)].at(-1);
        if (!last) continue;
        const length = Array.from(window.slice(0, last.index! + last[0].length)).length;
        if (length <= overlap) continue; // 不能只取到上一块留下的尾巴。
        end = start + length;
        break;
      }
    }
    const text = chars.slice(start, end).join("");
    const index = chunks.length; // 同一篇规则重新入库时，编号从零重新排。
    const { id, source, title, tags } = document;
    if (text.trim())
      chunks.push({ id: id + "#" + index, documentId: id, index, text, title, source, tags });
    if (end === chars.length) break; // 末尾无需再生成一个只有重叠文字的块。
    start = end - overlap;
  }
  return chunks;
};
