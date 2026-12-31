/**
 * RAG 通用类型（第3周：陪玩服务规则知识库 + 向量检索 + 混合检索）。
 */

/** 原始文档：平台服务规则、售后政策、打手入驻规则、FAQ 等运营维护的内容。 */
export type KnowledgeDocument = {
  /** 文档唯一 ID（重复 ingest 时按 ID 覆盖，实现幂等更新） */
  id: string;
  /** 标题（用于引用展示与关键词检索加权） */
  title: string;
  /** 正文全文 */
  content: string;
  /** 来源标识：如 manual:after-sale、manual:service-rules，便于按来源过滤/删除 */
  source: string;
  /** 业务标签：如 refund、dispatch、worker-join、faq */
  tags: string[];
  updatedAt: number;
};

/** 文档切分后的块（向量化的最小单位）。 */
export type KnowledgeChunk = {
  /** `${documentId}#${index}` */
  id: string;
  documentId: string;
  index: number;
  /** 块正文（含少量重叠，保证语义连续） */
  text: string;
  /** 冗余标题/来源/标签，检索结果可直接展示引用出处 */
  title: string;
  source: string;
  tags: string[];
};

/** 向量检索命中结果。 */
export type VectorSearchHit = {
  chunk: KnowledgeChunk;
  /** 相似度得分（余弦距离转换后的相似度，越大越相关，0~1） */
  score: number;
};

/** 混合检索最终结果：附带来源信息，供回答引用与前端「参考规则」展示。 */
export type RetrievalResult = {
  chunk: KnowledgeChunk;
  /** RRF 等融合后的最终得分 */
  score: number;
  /** 命中渠道：vector=语义，keyword=关键词，both=两者都命中 */
  matchedBy: "vector" | "keyword" | "both";
};
