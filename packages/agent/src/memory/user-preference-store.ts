import { z } from "zod";
import type { ChatMessage, LLMProvider } from "../llm/types";

/**
 * 用户偏好记忆（第3周：用户偏好记忆）。
 * 用途：用户说「我常玩王者荣耀，预算 50，微信区」→ 抽取为结构化偏好，
 * 后续推荐商品时自动注入 system prompt，实现「越用越懂你」。
 * 存储：Redis Hash `agent:prefs:{userId}`，字段即偏好键；敏感信息（身份证/手机号）禁止写入。
 */

/** 偏好结构：全部可选，只有从对话中明确提及的字段才更新。 */
export const userPreferenceSchema = z.object({
  /** 常玩游戏（如「王者荣耀」「三角洲行动」） */
  favoriteGames: z.array(z.string()).default([]),
  /** 预算区间（元） */
  budgetMin: z.number().nonnegative().optional(),
  budgetMax: z.number().nonnegative().optional(),
  /** 常用区服（微信区/QQ 区等） */
  preferredRegion: z.string().optional(),
  /** 服务偏好（如「上分」「陪聊」「冲榜」） */
  serviceGoals: z.array(z.string()).default([]),
  /** 其他长期偏好备注（必须是非敏感信息） */
  notes: z.string().max(200).optional()
});

export type UserPreference = z.infer<typeof userPreferenceSchema>;

export class UserPreferenceStore {
  constructor(
    private readonly redis: import("ioredis").Redis,
    private readonly options?: { ttlSeconds?: number }
  ) {}

  /** 读取偏好；不存在返回 userPreferenceSchema 的默认值（空对象解析结果）。 */
  async get(userId: string): Promise<UserPreference> {
    throw new Error("Not implemented: UserPreferenceStore.get", { cause: userId });
  }

  /**
   * 增量合并写入。
   * 实现步骤：
   * 1. 读旧值 → 与新值做字段级合并（数组合并去重；标量新值覆盖旧值；undefined 不覆盖）。
   * 2. 合并结果再过一次 schema 校验，写回 Hash 并续 TTL。
   */
  async merge(userId: string, patch: Partial<UserPreference>): Promise<UserPreference> {
    throw new Error("Not implemented: UserPreferenceStore.merge", { cause: { userId, patch } });
  }

  /** 清除偏好（用户要求「忘掉我的偏好」/隐私删除请求时调用）。 */
  async forget(userId: string): Promise<void> {
    throw new Error("Not implemented: UserPreferenceStore.forget", { cause: userId });
  }

  /**
   * 从最近对话中抽取偏好（在每次 run 结束后异步执行，可挂 BullMQ，不阻塞回复）。
   * 实现步骤：
   * 1. 取最近 N 条 user 消息，调 llm.generateStructured(userPreferenceSchema)。
   * 2. prompt 中明确「只抽取明确表达的长周期偏好；不要抽取一次性订单信息；没有则返回空」。
   * 3. 调 merge() 合并；敏感字段（手机号/身份证）正则过滤兜底。
   */
  async extractFromConversation(params: {
    llm: LLMProvider;
    userId: string;
    messages: ChatMessage[];
    signal?: AbortSignal;
  }): Promise<UserPreference> {
    throw new Error("Not implemented: UserPreferenceStore.extractFromConversation", {
      cause: params
    });
  }

  /** 把偏好渲染为注入 system prompt 的短文本（无偏好时返回空字符串，不浪费 token）。 */
  toPromptText(preference: UserPreference): string {
    throw new Error("Not implemented: UserPreferenceStore.toPromptText", { cause: preference });
  }
}
