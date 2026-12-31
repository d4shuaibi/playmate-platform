import { ProviderFailure } from "../integration/probe-error";
import { withRetry } from "../runtime/retry";
import { z } from "zod";

// 接口可以乱序返回。index 才是这条向量在本批输入里的位置。
const responseSchema = z.object({
  data: z.array(
    z.object({
      index: z.number().int().nonnegative(),
      embedding: z.array(z.number().finite())
    })
  )
});
/**
 * Embedding 抽象与 Qwen 实现（第3周：学习 Embedding）。
 * 使用 DashScope text-embedding-v4（OpenAI 兼容 /embeddings 端点）。
 */

export interface EmbeddingProvider {
  /** 向量维度（建表时 vector 维度必须与模型一致，text-embedding-v4 默认 1024） */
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
      /** 默认 text-embedding-v4。入库和查询要用同一个模型，即使维度相同，换模型也需要重新生成所有向量。 */
      model: string;
      /** text-embedding-v4 支持指定维度（1024/768/512...），建表前必须固定 */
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
    return (await this.embedBatch([text]))[0];
  }

  /**
   * 批量向量化。
   * 实现步骤：
   * 1. 按批大小（如 10，受 DashScope 限制）分组串行请求，失败组用 runtime/retry 重试。
   * 2. 响应 data 按 index 对齐回原文顺序，禁止直接用返回顺序。
   * 3. 校验每组向量维度一致。
   */
  async embedBatch(texts: string[], retries = 2): Promise<number[][]> {
    if (texts.some((text) => !text.trim())) throw new Error("无法为留白文本生成向量");
    const { apiKey, baseUrl, model } = this.deps;
    if (!apiKey && texts.length) throw new Error("未配置向量模型密钥");
    const vectors: number[][] = [];
    for (let start = 0; start < texts.length; start += 10) {
      const input = texts.slice(start, start + 10); // 最后一批可能不足十条。
      const batch = await withRetry(
        async () => {
          const response = await fetch(baseUrl.replace(/\/+$/, "") + "/embeddings", {
            method: "POST",
            signal: AbortSignal.timeout(8000),
            headers: { Authorization: "Bearer " + apiKey, "Content-Type": "application/json" },
            body: JSON.stringify({ input, model, dimensions: this.dimensions })
          });
          if (!response.ok) {
            const detail = (await response.json().catch(() => null)) as {
              error?: { code?: unknown };
              code?: unknown;
            } | null;
            throw new ProviderFailure(response.status, detail?.error?.code ?? detail?.code);
          }
          const parsed = responseSchema.safeParse(await response.json().catch(() => null));
          if (!parsed.success) throw new ProviderFailure(response.status, undefined);
          return parsed.data.data;
        },
        { retries }
      );
      if (batch.some((row) => row.embedding.length !== this.dimensions))
        throw Error("dimension mismatch");
      const ordered = batch.sort((a, b) => a.index - b.index);
      // 只检查条数还不够。两个 index 都是 0 也会使原文和向量错位。
      if (
        ordered.length !== input.length ||
        ordered.some(({ index, embedding }, i) => index !== i || !embedding.some(Boolean))
      )
        throw new Error("向量缺失、重复、全零或维度不符");
      vectors.push(...ordered.map((row) => row.embedding));
    }
    return vectors;
  }
}
