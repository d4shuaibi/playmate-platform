import { ZodError } from "zod";
import { LLMRequestError } from "../llm/types";

// 供应商可能在 message、code 或 HTML 中回显凭据。只允许本表里的固定名称出现在响应中。
const known = [
  "InvalidApiKey",
  "invalid_api_key",
  "AllocationQuota.FreeTierOnly",
  "Arrearage",
  "AccessDenied.Unpurchased",
  "ModelNotFound",
  "model_not_found",
  "InvalidParameter",
  "insufficient_quota",
  "InvalidParameter.DataInspection",
  "Throttling.RateQuota",
  "Throttling.AllocationQuota",
  "AccessDenied",
  "InvalidAccessKeyId.NotFound"
];

export class ProviderFailure extends Error {
  readonly providerCode?: string;
  constructor(
    readonly status: number,
    code: unknown
  ) {
    super("模型请求失败");
    this.providerCode = known.find((item) => item === code);
  }
}

export function validateProbe(key: string, url: string, model: string) {
  if (!key) throw Error("missing key");
  if (/^Bearer\s|[\s"']/i.test(key) || /[^!-~]/.test(key)) throw Error("bad key format");
  if (!model.trim() || /[\s"']/.test(model)) throw Error("bad model");
  const endpoint = URL.canParse(url) ? new URL(url) : null;
  if (
    !endpoint ||
    !["https:", "http:"].includes(endpoint.protocol) ||
    endpoint.username ||
    endpoint.password ||
    endpoint.search ||
    endpoint.hash ||
    /\/(embeddings|chat\/completions)\/*$/i.test(endpoint.pathname)
  )
    throw Error("bad url");
}

export function explainProbe(target: "embedding" | "deepseek", error: unknown) {
  const vector = target === "embedding";
  const key = vector ? "AGENT_EMBEDDING_KEY" : "DEEPSEEK_API_KEY";
  const url = vector ? "AGENT_EMBEDDING_URL" : "DEEPSEEK_BASE_URL";
  const model = vector ? "AGENT_EMBEDDING_MODEL" : "DEEPSEEK_MODEL";
  const status =
    error instanceof ProviderFailure || error instanceof LLMRequestError ? error.status : undefined;
  const code = error instanceof ProviderFailure ? error.providerCode : undefined;
  const result = (reason: string, message: string, http = 502) => ({
    http,
    body: { target, reason, message, upstreamStatus: status, providerCode: code }
  });
  const msg = error instanceof Error ? error.message : "";
  if (msg === "missing key")
    return result("missing_key", "未配置密钥，请在 API 服务中设置 " + key + " 并发布新版本。", 503);
  if (msg === "bad key format")
    return result("key_format", key + " 格式错误，请去掉引号、空格或 Bearer 前缀。", 503);
  if (msg === "bad url")
    return result(
      "endpoint",
      url +
        " 格式错误，请填写兼容接口根地址，不要附加 " +
        (vector ? "/embeddings" : " /chat/completions") +
        "。",
      503
    );
  if (msg === "bad model")
    return result("model_config", "请检查 " + model + " 是否为空或含引号、空格。", 503);
  if (msg === "bad dimensions")
    return result("dimensions", "请核对 AGENT_EMBEDDING_DIMENSIONS，本项目使用 1024 维。", 503);
  if (msg === "dimension mismatch")
    return result("dimension_mismatch", "模型返回的向量维度与配置不符，请核对模型和知识库维度。");
  if (error instanceof ZodError && !status)
    return result("config", "服务环境变量格式错误，请核对模型地址、超时和维度配置。", 503);
  if (code === "AllocationQuota.FreeTierOnly")
    return result("free_quota", "服务商报告免费额度限制，请核对当前工作空间、地域和用完即停设置。");
  if (code === "Arrearage" || status === 402)
    return result("billing", "服务商报告余额或账单异常，请核对密钥所属账号的余额及欠费状态。");
  if (code === "insufficient_quota" || code === "Throttling.AllocationQuota")
    return result("quota", "当前调用额度受限，请检查模型配额和工作空间限制。");
  if (
    status === 401 ||
    code === "InvalidAccessKeyId.NotFound" ||
    code === "InvalidApiKey" ||
    code === "invalid_api_key"
  )
    return result(
      "auth",
      "模型鉴权失败，请检查 " + key + " 是否有效，密钥和接口地址地域是否一致。"
    );
  if (code === "ModelNotFound" || code === "model_not_found")
    return result("model", "找不到模型，请检查 " + model + " 和当前工作空间的模型授权。");
  if (status === 403)
    return result("permission", "服务商拒绝访问，请检查模型开通状态、工作空间权限和 IP 白名单。");
  if (status === 404 || status === 405)
    return result("not_found", "模型接口或模型不存在，请核对 " + url + " 和 " + model + "。");
  if (status === 429) return result("rate", "服务商限制了请求，请检查调用频率和配额后重试。");
  if (status === 400 || status === 422)
    return result(
      "parameters",
      "服务商拒绝请求参数，请核对 " + model + (vector ? " 和向量维度" : " 及接口兼容性") + "。"
    );
  if (status && status >= 500 && status !== 504)
    return result("upstream", "模型服务暂不可用，请稍后重试。");
  if (status === 408 || status === 504) return result("timeout", "模型网关超时，请稍后重试。", 504);
  if (status && status >= 400)
    return result("rejected", "模型服务拒绝请求，请核对服务商调用记录。");
  const cause = error instanceof Error ? error.cause : null;
  const network = cause && typeof cause === "object" && "code" in cause ? cause.code : undefined;
  if (
    error instanceof Error &&
    (["AbortError", "TimeoutError"].includes(error.name) ||
      network === "ETIMEDOUT" ||
      network === "UND_ERR_CONNECT_TIMEOUT")
  )
    return result("timeout", "模型请求超时，请检查云托管公网出口和服务商可用性。", 504);
  if (network === "ENOTFOUND" || network === "EAI_AGAIN")
    return result("dns", "域名解析失败，请检查 " + url + " 的域名和云托管 DNS。");
  if (msg === "fetch failed" || (error instanceof LLMRequestError && !status))
    return result("network", "无法连接模型服务，请检查公网出口、网络和证书。");
  return result("response", "未获得有效模型响应，请检查接口兼容性并根据请求编号排查。");
}
