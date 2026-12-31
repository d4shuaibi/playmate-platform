import type { AgentEnv } from "../config/env";

/**
 * 腾讯云 ASR 语音识别（第5周：语音输入）。
 * 场景：小程序按住说话 → 上传音频 → 转文字 → 进入正常对话流程。
 * 接口选型：
 * - 一句话识别（SentenceRecognition）：≤60s 短语音，同步返回，适合客服语音输入；
 * - 录音文件识别（CreateRecTask + DescribeTaskStatus）：长音频异步任务（可挂 BullMQ 轮询）。
 * 鉴权：TC3-HMAC-SHA256 签名（与现有腾讯云 OCR 的签名方式一致，可复用其签名工具）。
 */

/** 识别结果。 */
export type AsrResult = {
  /** 识别文本 */
  text: string;
  /** 音频时长（毫秒），用于前端展示与计费核对 */
  durationMs?: number;
  /** 请求 ID（排查问题/对账） */
  requestId: string;
};

export class TencentAsrClient {
  constructor(private readonly env: AgentEnv["tencentAsr"]) {}

  /**
   * 一句话识别（同步）。
   * 实现步骤：
   * 1. 校验参数：音频格式（mp3/wav/m4a→pcm 转码策略自行约定）、大小 ≤ 1MB 级限制。
   * 2. 音频 Buffer → Base64，组装 SentenceRecognition 请求体（ProjectId/SubServiceType/EngSerViceType=16k_zh/VoiceFormat/VoiceBase64）。
   * 3. 计算 TC3-HMAC-SHA256 签名，POST 到 asr.tencentcloudapi.com。
   * 4. 解析 Response.Result → text；腾讯云业务错误码映射为可读错误。
   */
  async recognizeOnce(params: {
    audio: Buffer;
    format: "mp3" | "wav" | "m4a" | "pcm";
    signal?: AbortSignal;
  }): Promise<AsrResult> {
    throw new Error("Not implemented: TencentAsrClient.recognizeOnce", { cause: params });
  }

  /**
   * 创建长音频识别任务（异步）。
   * 返回任务 ID；由 BullMQ 任务轮询 DescribeTaskStatus 直到成功/失败并回写会话。
   */
  async createFileTask(params: {
    /** 音频文件公网可访问 URL（COS 临时链接） */
    audioUrl: string;
    signal?: AbortSignal;
  }): Promise<{ taskId: string }> {
    throw new Error("Not implemented: TencentAsrClient.createFileTask", { cause: params });
  }

  /** 查询长音频任务状态：返回 pending/running/done/failed 与识别文本。 */
  async describeFileTask(taskId: string): Promise<{
    status: "pending" | "running" | "done" | "failed";
    result?: AsrResult;
    errorMessage?: string;
  }> {
    throw new Error("Not implemented: TencentAsrClient.describeFileTask", { cause: taskId });
  }

  /**
   * TC3-HMAC-SHA256 签名计算（若 services/api 已有可复用实现，优先抽到 shared 后复用）。
   * 输入：secretId/secretKey/service=asr/host/action/payload/timestamp；
   * 输出：Authorization 头字符串。
   */
  private buildAuthorization(params: {
    action: string;
    payload: string;
    timestamp: number;
  }): string {
    throw new Error("Not implemented: TencentAsrClient.buildAuthorization", { cause: params });
  }
}
