/**
 * Embedding 抽象与 Qwen 实现（第3周：学习 Embedding）。
 * 使用 DashScope text-embedding-v3（OpenAI 兼容 /embeddings 端点）。
 */

export interface EmbeddingProvider {
  /** 向量维度（建表时 vector 维度必须与模型一致，text-embedding-v3 默认 1024） */
  readonly dimensions: number;
  /** 单条文本向量化（查询侧用）。 */
  embed(text: string): Promise<number[]>;
  /** 批量向量化（知识库灌库用，注意单次 batch 上限与限流）。 */
  embedBatch(texts: string[]): Promise<number[][]>;
}

export class QwenEmbeddingProvider implements EmbeddingProvider {
  readonly dimensions: number;

  constructor(
    private readonly deps: {
      apiKey: string;
      baseUrl: string;
      /** 默认 text-embedding-v3 */
      model: string;
      /** text-embedding-v3 支持指定维度（1024/768/512...），建表前必须固定 */
      dimensions?: number;
    }
  ) {
    this.dimensions = deps.dimensions ?? 1024;
  }

  /**
   * 单条向量化。
   * 实现步骤：
   * 1. POST `${baseUrl}/embeddings`，body { model, input: text, dimensions }。
   * 2. 解析 data[0].embedding 为 number[]，校验长度 === dimensions。
   * 3. 空文本直接抛错（空向量会污染检索）。
   */
  async embed(text: string): Promise<number[]> {
    throw new Error("Not implemented: QwenEmbeddingProvider.embed", { cause: text });
  }

  /**
   * 批量向量化。
   * 实现步骤：
   * 1. 按批大小（如 10，受 DashScope 限制）分组串行请求，失败组用 runtime/retry 重试。
   * 2. 响应 data 按 index 对齐回原文顺序，禁止直接用返回顺序。
   * 3. 校验每组向量维度一致。
   */
  async embedBatch(texts: string[]): Promise<number[][]> {
    throw new Error("Not implemented: QwenEmbeddingProvider.embedBatch", { cause: texts });
  }
}
