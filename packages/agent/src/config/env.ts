import { z } from "zod";

/**
 * Agent 运行配置（全部来自环境变量，禁止在代码中硬编码密钥）。
 * 与 `.env.example` 一一对应；启动时由 `loadAgentEnv()` 统一读取并校验。
 */
export type AgentEnv = {
  /** Qwen（DashScope OpenAI 兼容模式） */
  qwen: {
    /** DashScope API Key */
    apiKey: string;
    /** OpenAI 兼容接口地址，默认 https://dashscope.aliyuncs.com/compatible-mode/v1 */
    baseUrl: string;
    /** 文本对话主力模型，如 qwen-plus */
    model: string;
    /** 多模态模型，如 qwen-vl-plus（第5周图片理解用） */
    vlModel: string;
    /** 向量模型，如 text-embedding-v4（第3周 RAG 用） */
    embeddingModel: string;
  };
  /** DeepSeek（商品客服） */
  deepseek: {
    apiKey: string;
    baseUrl: string;
    model: string;
  };
  /** PostgreSQL + pgvector 连接串（向量库，独立于业务 MySQL） */
  pgvectorUrl: string;
  /** Redis 连接串（会话缓存 / 限流 / 幂等锁 / BullMQ） */
  redisUrl: string;
  /** Langfuse 可观测性配置；未配置时追踪降级为本地日志 */
  langfuse: {
    publicKey: string;
    secretKey: string;
    baseUrl: string;
  };
  /** 腾讯云 ASR 配置（第5周语音输入） */
  tencentAsr: {
    secretId: string;
    secretKey: string;
    appId: string;
  };
  /** Agent Loop 运行限制 */
  runtime: {
    /** 单轮对话最大 LLM 调用步数（含工具调用循环），防止死循环刷费用 */
    maxSteps: number;
    /** 单次 run 总超时（毫秒），超时必须中断并返回可恢复错误 */
    timeoutMs: number;
    /** 注入上下文的最大历史消息条数（超出后触发压缩） */
    historyLimit: number;
  };
};

/** 环境变量原始结构：先做格式校验，再做业务默认值填充。 */
const envSchema = z.object({
  QWEN_API_KEY: z.string().default(""),
  QWEN_BASE_URL: z.string().default("https://dashscope.aliyuncs.com/compatible-mode/v1"),
  QWEN_MODEL: z.string().default("qwen-plus"),
  QWEN_VL_MODEL: z.string().default("qwen-vl-plus"),
  QWEN_EMBEDDING_MODEL: z.string().default("text-embedding-v4"),
  DEEPSEEK_API_KEY: z.string().default(""),
  DEEPSEEK_BASE_URL: z.string().default("https://api.deepseek.com/v1"),
  DEEPSEEK_MODEL: z.string().default("deepseek-v4-pro"),
  PGVECTOR_URL: z.string().default(""),
  REDIS_URL: z.string().default("redis://127.0.0.1:6379"),
  LANGFUSE_PUBLIC_KEY: z.string().default(""),
  LANGFUSE_SECRET_KEY: z.string().default(""),
  LANGFUSE_BASE_URL: z.string().default("https://cloud.langfuse.com"),
  TENCENT_ASR_SECRET_ID: z.string().default(""),
  TENCENT_ASR_SECRET_KEY: z.string().default(""),
  TENCENT_ASR_APP_ID: z.string().default(""),
  AGENT_MAX_STEPS: z.coerce.number().int().positive().default(8),
  AGENT_TIMEOUT_MS: z.coerce.number().int().positive().default(30_000),
  AGENT_HISTORY_LIMIT: z.coerce.number().int().positive().default(20)
});

/** 环境变量原始结构（zod 推断类型，便于单测构造 fixture）。 */
export type RawAgentEnv = z.infer<typeof envSchema>;

/** 命令行先加载 .env.local，部署环境直接读取进程变量。 */
export function loadAgentEnv(): AgentEnv {
  const v = envSchema.parse(process.env);
  return {
    deepseek: {
      apiKey: v.DEEPSEEK_API_KEY.trim(),
      baseUrl: v.DEEPSEEK_BASE_URL,
      model: v.DEEPSEEK_MODEL
    },
    qwen: {
      apiKey: v.QWEN_API_KEY.trim(),
      baseUrl: v.QWEN_BASE_URL,
      model: v.QWEN_MODEL,
      vlModel: v.QWEN_VL_MODEL,
      embeddingModel: v.QWEN_EMBEDDING_MODEL
    },
    pgvectorUrl: v.PGVECTOR_URL,
    redisUrl: v.REDIS_URL,
    langfuse: {
      publicKey: v.LANGFUSE_PUBLIC_KEY,
      secretKey: v.LANGFUSE_SECRET_KEY,
      baseUrl: v.LANGFUSE_BASE_URL
    },
    tencentAsr: {
      secretId: v.TENCENT_ASR_SECRET_ID,
      secretKey: v.TENCENT_ASR_SECRET_KEY,
      appId: v.TENCENT_ASR_APP_ID
    },
    runtime: {
      maxSteps: v.AGENT_MAX_STEPS,
      timeoutMs: v.AGENT_TIMEOUT_MS,
      historyLimit: v.AGENT_HISTORY_LIMIT
    }
  };
}

export const isLangfuseEnabled = ({ langfuse }: AgentEnv): boolean =>
  Boolean(langfuse.publicKey && langfuse.secretKey);
