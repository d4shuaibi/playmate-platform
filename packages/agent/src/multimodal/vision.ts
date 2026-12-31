import type { AgentEnv } from "../config/env";
import type { LLMProvider } from "../llm/types";

/**
 * 图片理解（第5周：支持图片和结算截图理解）。
 * 模型：Qwen-VL（qwen-vl-plus），通过 OpenAI 兼容多模态消息（image_url 内容块）。
 * 场景：
 * 1. 用户发游戏结算截图 → 识别胜负/段位/KDA → 辅助判断服务是否达标（仅参考，不自动定责）。
 * 2. 用户发商品/规则截图 → 提取文字并回答问题。
 * 安全：图片域名白名单（仅允许小程序 COS/平台域名），防止 SSRF 拉取内网地址。
 */

/** 截图理解结果（结构化）。 */
export type ScreenshotInsight = {
  /** 图片类型：game_settlement=游戏结算页；payment=支付凭证；other=其他 */
  kind: "game_settlement" | "payment" | "other";
  /** 识别出的关键信息（自由文本摘要，供模型与客服参考） */
  summary: string;
  /** 结算截图专有：是否胜利（无法判断为 null） */
  victory?: boolean | null;
  /** 识别出的游戏名/段位/KDA 等键值对（可选） */
  attributes?: Record<string, string>;
  /** 置信度 0~1；低置信度回答必须注明「图片识别可能不准确」 */
  confidence: number;
};

export class VisionService {
  constructor(
    private readonly deps: {
      llm: LLMProvider;
      env: AgentEnv["qwen"];
    }
  ) {}

  /**
   * 理解单张图片。
   * 实现步骤：
   * 1. 校验 imageUrl：必须 https 且域名在白名单（COS/云托管域名），否则拒绝。
   * 2. 组装多模态 messages：system（识别任务说明 + 输出 JSON 约束）+ user（image_url + 用户问题）。
   * 3. 调 llm.generateStructured 得到 ScreenshotInsight（vlModel 需要单独的 provider 实例或按请求覆盖 model）。
   * 4. 返回结构化结果；低置信度结果保留 confidence 供上层话术兜底。
   */
  async understandImage(params: {
    imageUrl: string;
    /** 用户随图片提出的问题，如「这局算赢了吗」「帮我看看这个订单截图」 */
    question?: string;
    signal?: AbortSignal;
  }): Promise<ScreenshotInsight> {
    throw new Error("Not implemented: VisionService.understandImage", { cause: params });
  }
}
