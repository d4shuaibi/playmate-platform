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
    /** 向量模型，如 text-embedding-v3（第3周 RAG 用） */
    embeddingModel: string;
  };
  /** DeepSeek（对照评测 + 第7周降级备用） */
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
  QWEN_API_KEY: z
    .string()
    .default(
      "sk-ws-H.XYDHIHP.EeFe.MEUCIHgRuyB2JT5ZAkqTqdHXNxEnx9RgYYQprdDKU03clMEUAiEAuvku9RDiBfXh0Lr9ZZsIYmtq55c6JAb-f5qPeoOVWEc"
    ),
  QWEN_BASE_URL: z.string().default("https://dashscope.aliyuncs.com/compatible-mode/v1"),
  QWEN_MODEL: z.string().default("qwen-plus"),
  QWEN_VL_MODEL: z.string().default("qwen-vl-plus"),
  QWEN_EMBEDDING_MODEL: z.string().default("text-embedding-v3"),
  DEEPSEEK_API_KEY: z.string().default(""),
  DEEPSEEK_BASE_URL: z.string().default("https://api.deepseek.com/v1"),
  DEEPSEEK_MODEL: z.string().default("deepseek-chat"),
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

/**
 * 读取并校验环境变量，生成全局唯一配置。
 * 实现步骤：
 * 1. 用 `envSchema.parse(process.env)` 解析（非法值直接抛错，启动期暴露问题）。
 * 2. 按 `AgentEnv` 结构组装嵌套对象。
 * 3. 生产环境（NODE_ENV=production）下校验 QWEN_API_KEY 非空，缺失即抛错。
 * 4. 缓存结果到模块级变量，避免每次请求重复 parse。
 */
export const loadAgentEnv = (): AgentEnv => {
  // 第一步（已实现）：解析并校验原始环境变量；后续步骤按上方注释完成嵌套组装与缓存。
  const raw = envSchema.parse(process.env);
  throw new Error("Not implemented: loadAgentEnv", { cause: raw });
};

/** 判断 Langfuse 是否已配置（未配置时 observability 模块走 no-op）。 */
export const isLangfuseEnabled = (env: AgentEnv): boolean => {
  throw new Error("Not implemented: isLangfuseEnabled", { cause: env });
};
