import type { AgentEnv } from "../config/env";
import type { AgentRuntime } from "../runtime/agent-loop";
import type { ConversationStore } from "../memory/conversation-store";
import type { UserPreferenceStore } from "../memory/user-preference-store";
import type { KnowledgeBase } from "../rag/knowledge-base";
import type { AgentEvent } from "../runtime/types";
import type { AgentRunResult } from "../runtime/types";
import type { AgentCard } from "./cards";

/**
 * Agent 对话门面（第5周：小程序前端集成的服务端入口）。
 * 由 services/api 的 AI 客服 Controller 调用：
 *   POST /api/mini/ai-chat/sessions           → createSession
 *   POST /api/mini/ai-chat/sessions/:id/chat  → chat / chatStream（SSE）
 *   GET  /api/mini/ai-chat/sessions/:id       → getHistory
 * 本类只做编排：装载会话 → 注入偏好与 RAG 规则 → 调 AgentRuntime → 落库 → 触发异步偏好抽取。
 * 工具权限、限流、注入防护在更外层（security/*）或本类入口处组合。
 */

/** 单次对话输入。 */
export type ChatInput = {
  sessionId: string;
  userId: string;
  role: "user" | "worker";
  /** 用户文本（语音输入已由 ASR 转写为文本） */
  message: string;
  /** 附带图片 URL（可选，走 VisionService 识别后以文本摘要形式并入上下文） */
  imageUrls?: string[];
};

/** 对话输出（非流式）。 */
export type ChatOutput = {
  answer: string;
  /** 从本步工具结果中提取的业务卡片（商品/订单/售后），可为空数组 */
  cards: AgentCard[];
  run: AgentRunResult;
};

export class AgentChatService {
  constructor(
    private readonly deps: {
      runtime: AgentRuntime;
      conversations: ConversationStore;
      preferences: UserPreferenceStore;
      knowledgeBase: KnowledgeBase;
      env: AgentEnv;
      /** 异步任务触发器：偏好抽取/评测采样等（由 BullMQ 适配器注入，测试可传同步实现） */
      enqueueAfterChat?: (params: { sessionId: string; userId: string }) => Promise<void>;
      /** 人工接管判断：返回 true 时本服务只记录消息不自动回复 */
      isHumanTakeover?: (sessionId: string) => Promise<boolean>;
    }
  ) {}

  /** 创建会话：生成 sessionId（`s_${userId}_${uuid}`），写入 meta，返回会话 ID。 */
  async createSession(userId: string): Promise<{ sessionId: string }> {
    throw new Error("Not implemented: AgentChatService.createSession", { cause: userId });
  }

  /**
   * 非流式对话。
   * 实现步骤：
   * 1. 人工接管检查：接管中 → 只 append 用户消息，返回提示「人工客服接入中」。
   * 2. 读取历史（loadMessages）→ shouldCompress 判断 → 必要时 compressHistory。
   * 3. 并行获取：用户偏好（toPromptText）、RAG 规则（retrieve(message) → buildContextText）。
   * 4. 组装 messages：[system(buildSystemPrompt + 偏好 + 规则), ...历史, user 当前消息]。
   * 5. runtime.run() → 从 steps 中提取卡片数据（buildProductCard/buildOrderCard）。
   * 6. appendMessages 落库（用户消息 + run 产生的 assistant/tool 消息）。
   * 7. enqueueAfterChat 触发异步偏好抽取；返回 ChatOutput。
   */
  async chat(input: ChatInput): Promise<ChatOutput> {
    throw new Error("Not implemented: AgentChatService.chat", { cause: input });
  }

  /**
   * 流式对话：流程同 chat，但调 runtime.runStream 并透传事件；
   * 卡片以 {type:"card", card} 形式附加在事件流末尾（done 之前）下发。
   * 异常时必须先发 error 事件再关闭流，前端据此展示兜底话术。
   */
  async *chatStream(
    input: ChatInput
  ): AsyncIterable<AgentEvent | { type: "card"; card: AgentCard }> {
    // 骨架占位：以 error 事件终止流，待实现后替换为真实对话事件序列。
    yield { type: "error", error: new Error("Not implemented: AgentChatService.chatStream") };
    void input;
  }

  /** 读取会话历史（小程序聊天页回填；只返回 user/assistant 文本消息，tool 消息按需要折叠）。 */
  async getHistory(sessionId: string): Promise<{
    messages: Array<{ role: string; content: string; createdAt?: number }>;
  }> {
    throw new Error("Not implemented: AgentChatService.getHistory", { cause: sessionId });
  }

  /** 清空会话（「新对话」按钮）：清理消息与 checkpoint，保留用户偏好。 */
  async resetSession(sessionId: string): Promise<void> {
    throw new Error("Not implemented: AgentChatService.resetSession", { cause: sessionId });
  }
}
