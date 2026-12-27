import { officialApp, paymentEnabled } from "../auth/official-config";
import { Injectable, Logger } from "@nestjs/common";
import * as crypto from "crypto";
import * as fs from "fs";
import type { IncomingHttpHeaders } from "http";
import * as path from "path";

// 仅携带微信错误码，避免原始响应中的签名、订单明细出现在日志或页面。
export class RefundApiError extends Error {
  readonly providerCode: string;
  constructor(
    readonly stage: "查询" | "申请",
    readonly status: number,
    body: string
  ) {
    let code = "UNKNOWN";
    try {
      const data = JSON.parse(body) as { code?: unknown };
      if (typeof data?.code === "string" && /^[A-Z][A-Z0-9_]{1,47}$/.test(data.code))
        code = data.code;
    } catch {
      /* 网关可能返回非 JSON 内容 */
    }
    super(`微信退款${stage} HTTP ${status}（${code}）`);
    this.providerCode = code;
  }
}

// 云托管环境变量可能将 PEM 的换行转成空格或字面量 \n。
function normalizePayPem(value: string): string {
  const pem = value
    .trim()
    .replace(/^(['"])([\s\S]*)\1$/, "$2")
    .replace(/\\+r|\\+n/g, "\n")
    .trim();
  const match =
    /^-----BEGIN ((?:RSA )?(?:PRIVATE|PUBLIC) KEY)-----([A-Za-z0-9+/=\s]+)-----END \1-----$/.exec(
      pem
    );
  if (!match) return pem;
  const body = match[2]
    .replace(/\s/g, "")
    .match(/.{1,64}/g)
    ?.join("\n");
  return "-----BEGIN " + match[1] + "-----\n" + (body ?? "") + "\n-----END " + match[1] + "-----\n";
}

/** 读取微信支付回调 HTTP 头（Express 已规范为小写键名） */
const pickHttpHeader = (headers: IncomingHttpHeaders, name: string): string => {
  const raw = headers[name.toLowerCase()];
  if (Array.isArray(raw)) return raw[0] ?? "";
  if (typeof raw === "string") return raw;
  return "";
};

/** 小程序调起支付所需字段（与 wx.requestPayment / Taro.requestPayment 一致） */
export type MiniProgramPaymentParams = {
  timeStamp: string;
  nonceStr: string;
  package: string;
  signType: "RSA";
  paySign: string;
};

type JsapiCreateResult = {
  prepay_id: string;
};

/**
 * 微信支付商户 API v3（JSAPI/小程序下单 + 调起签名）。
 * 文档：https://pay.weixin.qq.com/doc/v3/merchant/4012791911
 */
@Injectable()
export class WechatPayService {
  private readonly logger = new Logger(WechatPayService.name);

  /** 缓存：微信支付平台公钥 PEM（用于回调验签） */
  private wechatPayPublicKeyPemCache: string | null | undefined;

  /**
   * 是否在本地无商户号时直接视为支付成功（仅开发联调订单状态机，不走真实收银台）。
   */
  private readonly devSimulate =
    (process.env.WECHAT_PAY_DEV_SIMULATE ?? "").toLowerCase() === "true";

  private get mchId(): string {
    return process.env.WECHAT_PAY_MCH_ID ?? "";
  }

  private get appId(): string {
    return process.env.WECHAT_PAY_APP_ID ?? process.env.WECHAT_MINI_APPID ?? "";
  }

  private get merchantSerial(): string {
    return process.env.WECHAT_PAY_MERCHANT_CERT_SERIAL ?? "";
  }

  private get apiV3Key(): string {
    return process.env.WECHAT_PAY_API_V3_KEY ?? "";
  }

  private get notifyUrl(): string {
    return process.env.WECHAT_PAY_NOTIFY_URL ?? "";
  }

  private get privateKeyPem(): string {
    const inline = process.env.WECHAT_PAY_PRIVATE_KEY ?? "";
    if (inline.includes("BEGIN")) return inline;

    const filePath = process.env.WECHAT_PAY_PRIVATE_KEY_PATH ?? "";
    if (filePath.trim()) {
      const absolute = path.isAbsolute(filePath) ? filePath : path.join(process.cwd(), filePath);
      try {
        return fs.readFileSync(absolute, "utf8").trim();
      } catch (e) {
        this.logger.warn(
          `读取 WECHAT_PAY_PRIVATE_KEY_PATH 失败：${e instanceof Error ? e.message : String(e)}`
        );
      }
    }
    return "";
  }

  private merchantSigningKey(): crypto.KeyObject {
    try {
      const key = crypto.createPrivateKey(normalizePayPem(this.privateKeyPem));
      if (key.asymmetricKeyType === "rsa") return key;
    } catch {
      // 不向客户端返回 OpenSSL 内部错误或密钥内容。
    }
    throw new Error(
      "微信支付商户私钥解析失败，请检查 WECHAT_PAY_PRIVATE_KEY 或 WECHAT_PAY_PRIVATE_KEY_PATH 是否提供完整的 apiclient_key.pem"
    );
  }

  /** 商户私钥与证书序列号齐备时可调真实下单 */
  isLiveConfigured(): boolean {
    return Boolean(
      this.mchId &&
      (this.appId || officialApp()) &&
      this.merchantSerial &&
      this.privateKeyPem &&
      this.apiV3Key &&
      this.notifyUrl
    );
  }

  shouldSimulateImmediatePay(): boolean {
    if (this.devSimulate && process.env.NODE_ENV === "development") return true;
    // 生产环境下，配置不全时绝不自动“模拟支付成功”，避免漏配 WECHAT_PAY_* 导致订单被免费置为已支付；
    // 此时走真实下单分支会抛出明确错误，便于排查。
    if (process.env.NODE_ENV !== "development" && process.env.NODE_ENV !== "test") return false;
    return !this.isLiveConfigured();
  }

  /**
   * JSAPI 下单，返回 prepay_id。
   */
  async jsapiCreateOrder(params: {
    /** 商户侧唯一单号，可与业务订单 id 对齐（≤32 字节常用约束） */
    outTradeNo: string;
    description: string;
    /** 单位：分 */
    amountFen: number;
    payerOpenId: string;
    official?: boolean;
  }): Promise<{ prepayId: string }> {
    if (!this.isLiveConfigured() || (params.official ? !this.officialReady() : !this.appId)) {
      throw new Error("微信支付商户参数未配置完整（WECHAT_PAY_*）");
    }

    const urlPath = "/v3/pay/transactions/jsapi";
    const host = "https://api.mch.weixin.qq.com";
    const bodyObj = {
      appid: params.official ? officialApp() : this.appId,
      mchid: this.mchId,
      description: params.description.slice(0, 127),
      out_trade_no: params.outTradeNo,
      notify_url: this.notifyUrl,
      amount: {
        total: params.amountFen,
        currency: "CNY"
      },
      payer: {
        openid: params.payerOpenId
      }
    };
    const bodyStr = JSON.stringify(bodyObj);
    const authorization = this.buildAuthorizationHeader("POST", urlPath, bodyStr);

    const reqHeaders: Record<string, string> = {
      "Content-Type": "application/json",
      Accept: "application/json",
      Authorization: authorization,
      "User-Agent": "PlaymatePlatform/1.0"
    };

    /** 请求-应答场景：携带微信支付公钥 ID（与商户平台下载的 pub_key 对应） */
    const wechatPubSerial = process.env.WECHAT_PAY_PUBLIC_KEY_ID?.trim() ?? "";
    if (wechatPubSerial) {
      reqHeaders["Wechatpay-Serial"] = wechatPubSerial;
    }

    const res = await fetch(`${host}${urlPath}`, {
      signal: AbortSignal.timeout(10000),
      method: "POST",
      headers: reqHeaders,
      body: bodyStr
    });

    const text = await res.text();
    if (!res.ok) {
      this.logger.warn(`Wechat jsapi HTTP ${res.status}`);
      throw new Error(`微信支付下单失败（HTTP ${res.status}）`);
    }

    if (params.official) this.verifyResponse(res, text);
    const parsed = JSON.parse(text) as JsapiCreateResult | { message?: string; code?: string };
    if (!parsed || typeof parsed !== "object" || !("prepay_id" in parsed)) {
      this.logger.warn(`Wechat jsapi unexpected body`);
      throw new Error("微信支付返回异常");
    }

    return { prepayId: parsed.prepay_id };
  }

  /**
   * 申请退款（商户 API v3）。原路退回到付款账户。
   * 文档：https://pay.weixin.qq.com/doc/v3/merchant/4012791898（退款 API）
   */
  async refund(params: {
    /** 原支付的商户订单号（= 业务订单 id） */
    outTradeNo: string;
    /** 商户退款单号（自定义，唯一） */
    outRefundNo: string;
    /** 退款金额，单位：分 */
    refundFen: number;
    /** 订单总金额，单位：分 */
    totalFen: number;
    reason?: string;
  }): Promise<{ refundId: string; status: string }> {
    if (!this.isLiveConfigured()) {
      throw new Error("微信支付商户参数未配置完整（WECHAT_PAY_*）");
    }

    const urlPath = "/v3/refund/domestic/refunds";
    const host = "https://api.mch.weixin.qq.com";
    const bodyObj: Record<string, unknown> = {
      out_trade_no: params.outTradeNo,
      out_refund_no: params.outRefundNo,
      amount: {
        refund: params.refundFen,
        total: params.totalFen,
        currency: "CNY"
      }
    };
    if (params.reason) bodyObj.reason = params.reason.slice(0, 80);
    if (this.notifyUrl) bodyObj.notify_url = this.notifyUrl;

    const bodyStr = JSON.stringify(bodyObj);
    const authorization = this.buildAuthorizationHeader("POST", urlPath, bodyStr);

    const res = await fetch(`${host}${urlPath}`, {
      signal: AbortSignal.timeout(10000),
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        Authorization: authorization,
        "User-Agent": "PlaymatePlatform/1.0"
      },
      body: bodyStr
    });

    const text = await res.text();
    if (!res.ok) {
      throw new RefundApiError("申请", res.status, text);
    }

    this.verifyResponse(res, text);
    const parsed = JSON.parse(text) as {
      refund_id?: string;
      status?: string;
      out_trade_no?: string;
      out_refund_no?: string;
      amount?: { refund?: number; total?: number; currency?: string };
    };
    if (
      !parsed?.refund_id ||
      parsed.out_trade_no !== params.outTradeNo ||
      parsed.out_refund_no !== params.outRefundNo ||
      parsed.amount?.refund !== params.refundFen ||
      parsed.amount.total !== params.totalFen ||
      parsed.amount.currency !== "CNY"
    ) {
      this.logger.warn(`Wechat refund unexpected body`);
      throw new Error("微信退款返回异常");
    }
    return { refundId: parsed.refund_id, status: parsed.status ?? "" };
  }

  async queryRefund(outRefundNo: string): Promise<Record<string, unknown> | null> {
    const path = "/v3/refund/domestic/refunds/" + encodeURIComponent(outRefundNo);
    const res = await fetch("https://api.mch.weixin.qq.com" + path, {
      headers: {
        Authorization: this.buildAuthorizationHeader("GET", path, ""),
        Accept: "application/json"
      },
      signal: AbortSignal.timeout(10000)
    });
    if (!res.ok) {
      const text = await res.text();
      if (
        res.status === 404 &&
        (JSON.parse(text) as { code?: string })?.code === "RESOURCE_NOT_EXISTS"
      )
        return null;
      throw new RefundApiError("查询", res.status, text);
    }
    const text = await res.text();
    const result: unknown = JSON.parse(text);
    if (!result || typeof result !== "object" || Array.isArray(result))
      throw new Error("退款查单响应无效");
    this.verifyResponse(res, text);
    return result as Record<string, unknown>;
  }

  officialReady() {
    if (
      !paymentEnabled() ||
      this.apiV3Key.length !== 32 ||
      !this.notifyUrl.startsWith("https://") ||
      !this.wechatPayPublicKeyIdAllowlist().length
    )
      return false;
    try {
      if (!this.isLiveConfigured()) return false;
      this.merchantSigningKey();
      return (
        crypto.createPublicKey(this.resolveWechatPayPublicKeyPem() || "").asymmetricKeyType ===
        "rsa"
      );
    } catch {
      return false;
    }
  }
  private verifyResponse(res: Response, text: string) {
    if (!this.verifyNotifySignature(Object.fromEntries(res.headers.entries()), text))
      throw Error("微信支付响应验签失败");
  }

  matchesMerchant(result: Record<string, unknown>, orderAppId?: string | null) {
    return (
      !!this.mchId &&
      result.mchid === this.mchId &&
      !!result.appid &&
      (orderAppId
        ? orderAppId === officialApp() && result.appid === orderAppId
        : result.appid === this.appId)
    );
  }

  /**
   * 按商户订单号查单（商户 API v3）。用于支付成功后主动同步状态，兜底异步通知延迟/丢失。
   * GET /v3/pay/transactions/out-trade-no/{out_trade_no}?mchid=xxx
   */
  public async queryOrderByOutTradeNo(outTradeNo: string): Promise<Record<string, unknown>> {
    if (!this.isLiveConfigured()) {
      throw new Error("微信支付商户参数未配置完整（WECHAT_PAY_*）");
    }

    const urlPath = `/v3/pay/transactions/out-trade-no/${encodeURIComponent(outTradeNo)}?mchid=${encodeURIComponent(this.mchId)}`;
    const host = "https://api.mch.weixin.qq.com";
    const authorization = this.buildAuthorizationHeader("GET", urlPath, "");

    const res = await fetch(`${host}${urlPath}`, {
      signal: AbortSignal.timeout(10000),
      method: "GET",
      headers: {
        Accept: "application/json",
        Authorization: authorization,
        "User-Agent": "PlaymatePlatform/1.0"
      }
    });

    const text = await res.text();
    if (!res.ok) {
      this.logger.warn(`Wechat query HTTP ${res.status}`);
      throw new Error(`微信查单失败（HTTP ${res.status}）`);
    }

    this.verifyResponse(res, text);
    return JSON.parse(text) as Record<string, unknown>;
  }

  /**
   * 生成小程序调起支付参数（RSA 签名 paySign）。
   */
  buildMiniProgramPaymentParams(
    prepayId: string,
    official = false
  ): MiniProgramPaymentParams & { appId?: string } {
    const appId = official ? officialApp() : this.appId;
    const privateKey = this.merchantSigningKey();
    const timeStamp = String(Math.floor(Date.now() / 1000));
    const nonceStr = crypto.randomBytes(16).toString("hex");
    const pkg = `prepay_id=${prepayId}`;
    const message = `${appId}\n${timeStamp}\n${nonceStr}\n${pkg}\n`;
    const sign = crypto.sign("sha256", Buffer.from(message, "utf8"), privateKey);
    const paySign = sign.toString("base64");

    return {
      ...(official ? { appId } : {}),
      timeStamp,
      nonceStr,
      package: pkg,
      signType: "RSA",
      paySign
    };
  }

  /**
   * 解密支付结果通知 resource（AEAD_AES_256_GCM）。
   */
  decryptNotifyResource(resource: {
    algorithm?: string;
    ciphertext?: string;
    associated_data?: string;
    nonce?: string;
  }): Record<string, unknown> | null {
    const key = this.apiV3Key;
    if (!key || key.length !== 32) {
      this.logger.error("WECHAT_PAY_API_V3_KEY 须为 32 字节字符串");
      return null;
    }
    if (resource.algorithm !== "AEAD_AES_256_GCM" || !resource.ciphertext || !resource.nonce)
      return null;

    return this.tryDecryptGcm(
      key,
      resource.nonce,
      resource.ciphertext,
      resource.associated_data ?? ""
    );
  }

  /**
   * 异步通知验签：使用商户平台「微信支付公钥」与回调头 Wechatpay-Serial / Signature。
   * 参见：https://pay.weixin.qq.com/doc/v3/partner/4012925323
   */
  verifyNotifySignature(headers: IncomingHttpHeaders, rawBody: string): boolean {
    const pem = this.resolveWechatPayPublicKeyPem();
    if (!pem) {
      this.logger.error("未配置微信支付平台公钥，拒绝回调");
      return false;
    }
    const signature = pickHttpHeader(headers, "Wechatpay-Signature");
    const timestamp = pickHttpHeader(headers, "Wechatpay-Timestamp");
    const nonce = pickHttpHeader(headers, "Wechatpay-Nonce");
    const serial = pickHttpHeader(headers, "Wechatpay-Serial");

    if (
      !signature ||
      !/^\d{10}$/.test(timestamp) ||
      Math.abs(Date.now() / 1000 - Number(timestamp)) > 300 ||
      !nonce ||
      !serial
    ) {
      this.logger.warn("微信支付回调缺少验签 HTTP 头（Wechatpay-*）");
      return false;
    }

    const allowList = this.wechatPayPublicKeyIdAllowlist();
    if (!allowList.includes(serial)) {
      this.logger.warn(`Wechatpay-Serial 不在信任列表：${serial}`);
      return false;
    }

    try {
      const publicKey = crypto.createPublicKey(pem);
      const message = `${timestamp}\n${nonce}\n${rawBody}\n`;
      const ok = crypto.verify(
        "RSA-SHA256",
        Buffer.from(message, "utf8"),
        publicKey,
        Buffer.from(signature, "base64")
      );
      if (!ok) this.logger.warn("微信支付回调 RSA-SHA256 验签未通过");
      return ok;
    } catch (e) {
      this.logger.warn(`微信支付回调验签异常：${e instanceof Error ? e.message : String(e)}`);
      return false;
    }
  }

  /**
   * 解析 WECHAT_PAY_PUBLIC_KEY_ID_ALLOWLIST 或 WECHAT_PAY_PUBLIC_KEY_ID（逗号分隔）。
   */
  private wechatPayPublicKeyIdAllowlist(): string[] {
    const raw =
      process.env.WECHAT_PAY_PUBLIC_KEY_ID_ALLOWLIST ?? process.env.WECHAT_PAY_PUBLIC_KEY_ID ?? "";
    return raw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  }

  /**
   * 加载商户平台下载的微信支付公钥 PEM（路径优先于内联）。
   */
  private resolveWechatPayPublicKeyPem(): string | null {
    if (this.wechatPayPublicKeyPemCache !== undefined) {
      return this.wechatPayPublicKeyPemCache;
    }

    const inline = process.env.WECHAT_PAY_PUBLIC_KEY_PEM ?? "";
    if (inline.includes("BEGIN")) {
      this.wechatPayPublicKeyPemCache = normalizePayPem(inline);
      return this.wechatPayPublicKeyPemCache;
    }

    const relPath = process.env.WECHAT_PAY_PUBLIC_KEY_PATH ?? "";
    if (relPath.trim()) {
      try {
        const absolute = path.isAbsolute(relPath) ? relPath : path.join(process.cwd(), relPath);
        const buf = fs.readFileSync(absolute, "utf8");
        this.wechatPayPublicKeyPemCache = buf.trim();
        return this.wechatPayPublicKeyPemCache;
      } catch (e) {
        this.logger.warn(
          `读取 WECHAT_PAY_PUBLIC_KEY_PATH 失败：${e instanceof Error ? e.message : String(e)}`
        );
        this.wechatPayPublicKeyPemCache = null;
        return null;
      }
    }

    this.wechatPayPublicKeyPemCache = null;
    return null;
  }

  private tryDecryptGcm(
    apiKey: string,
    nonceStr: string,
    ciphertextB64: string,
    associatedData: string
  ): Record<string, unknown> | null {
    try {
      const ciphertext = Buffer.from(ciphertextB64, "base64");
      const authTag = ciphertext.subarray(ciphertext.length - 16);
      const data = ciphertext.subarray(0, ciphertext.length - 16);
      const decipher = crypto.createDecipheriv(
        "aes-256-gcm",
        Buffer.from(apiKey, "utf8"),
        Buffer.from(nonceStr, "utf8")
      );
      decipher.setAuthTag(authTag);
      const aadBuf = Buffer.from(associatedData, "utf8");
      if (aadBuf.length > 0) {
        decipher.setAAD(aadBuf);
      }

      const decrypted = Buffer.concat([decipher.update(data), decipher.final()]);
      return JSON.parse(decrypted.toString("utf8")) as Record<string, unknown>;
    } catch {
      return null;
    }
  }

  private buildAuthorizationHeader(method: string, urlPath: string, body: string): string {
    const timestamp = String(Math.floor(Date.now() / 1000));
    const nonce = crypto.randomBytes(16).toString("hex");
    const message = `${method}\n${urlPath}\n${timestamp}\n${nonce}\n${body}\n`;
    const privateKey = this.merchantSigningKey();
    const signature = crypto.sign("sha256", Buffer.from(message, "utf8"), privateKey);
    const signBase64 = signature.toString("base64");

    return [
      `WECHATPAY2-SHA256-RSA2048 mchid="${this.mchId}"`,
      `nonce_str="${nonce}"`,
      `timestamp="${timestamp}"`,
      `serial_no="${this.merchantSerial}"`,
      `signature="${signBase64}"`
    ].join(",");
  }
}
