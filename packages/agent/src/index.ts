/**
 * @playmate/agent 包入口。
 * 业务型 AI 客服 Agent：商品推荐、辅助下单、订单查询、售后投诉处理。
 *
 * 模块地图（按学习/建设阶段）：
 * - 第1周 llm/* + tools/*：手动调用模型、流式/结构化输出、商品与订单工具。
 * - 第2周 runtime/*：手写 Agent Loop（连续工具调用、步数/超时/重试/异常兜底）。
 * - 第3周 memory/* + rag/*：多轮会话、上下文压缩、偏好记忆、pgvector 混合检索知识库。
 * - 第4周 workflows/*：LangGraph 售后投诉状态图、Checkpoint、人工审核接管。
 * - 第5周 multimodal/* + integration/*：ASR、图片理解、业务卡片、小程序对话门面。
 * - 第6周 observability/* + evaluation/*：Langfuse、成本延迟指标、评测集与模型对比。
 * - 第7周 security/* + jobs/*：注入防护、权限隔离、幂等、限流、降级、BullMQ。
 * - 第8周 mcp/*：业务工具 MCP 化。
 */

// config
export * from "./config/env";

// llm
export * from "./llm/types";
export * from "./llm/qwen.provider";
export * from "./llm/deepseek.provider";
export * from "./llm/fallback.provider";
export * from "./llm/stream";
export * from "./llm/structured";

// tools
export * from "./tools/types";
export * from "./tools/registry";
export * from "./tools/product.tools";
export * from "./tools/order.tools";
export * from "./tools/after-sales.tools";

// runtime
export * from "./runtime/agent-loop";
export * from "./runtime/types";
export * from "./runtime/errors";
export * from "./runtime/retry";
export * from "./runtime/timeout";

// memory
export * from "./memory/conversation-store";
export * from "./memory/context-compressor";
export * from "./memory/user-preference-store";

// rag
export * from "./rag/types";
export * from "./rag/embeddings";
export * from "./rag/pgvector-store";
export * from "./rag/chunker";
export * from "./rag/hybrid-search";
export * from "./rag/knowledge-base";

export * from "./rag/service";

// workflows
export * from "./workflows/complaint-state";
export * from "./workflows/complaint-graph";
export * from "./workflows/checkpointer";
export * from "./workflows/human-review";

// multimodal & integration
export * from "./multimodal/tencent-asr";
export * from "./multimodal/vision";
export * from "./integration/cards";
export * from "./integration/agent-chat-service";

// observability & evaluation
export * from "./observability/langfuse";
export * from "./observability/metrics";
export * from "./evaluation/types";
export * from "./evaluation/scorers";
export * from "./evaluation/eval-runner";
export * from "./evaluation/model-comparison";

// security & jobs & mcp
export * from "./security/prompt-injection";
export * from "./security/permission-policy";
export * from "./security/idempotency";
export * from "./security/rate-limiter";
export * from "./jobs/queues";
export * from "./jobs/workers";
export * from "./mcp/mcp-server";
