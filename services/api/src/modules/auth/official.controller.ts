import { Body, Controller, Get, Header, Post } from "@nestjs/common";
import { createHash, randomBytes } from "node:crypto";
import { PrismaService } from "../../prisma/prisma.service";
import { AuthTokenService } from "./auth-token.service";
import { httpsJson } from "../../lib/https-json";
import { WechatPayService } from "../order/wechat-pay.service";
import { officialApp, officialOrigin } from "./official-config";

const digest = (v: string) => createHash("sha256").update(v).digest("hex");
const fail = (message: string) => ({ code: 400, message, data: null });
const ok = <T>(data: T) => ({ code: 0, message: "ok", data });
const secret = () => process.env.WECHAT_OA_SECRET?.trim();
const ready = () => !!(officialApp() && secret() && officialOrigin());

@Controller("auth/official")
export class OfficialController {
  constructor(
    private db: PrismaService,
    private tokens: AuthTokenService,
    private payment: WechatPayService
  ) {}

  @Get("config")
  @Header("Cache-Control", "no-store")
  config() {
    return ok({
      login: ready(),
      pay: ready() && this.payment.officialReady(),
      origin: officialOrigin()
    });
  }

  // 只使用配置中的回跳地址。独立的浏览器凭据不放在授权链接里。
  @Post("start")
  @Header("Cache-Control", "no-store")
  async start() {
    if (!ready()) return fail("服务号网页授权尚未配置");
    const state = randomBytes(24).toString("hex"),
      verifier = randomBytes(32).toString("hex");
    await this.db.webLoginState.deleteMany({ where: { expiresAt: { lt: new Date() } } });
    await this.db.webLoginState.create({
      data: { state, proof: digest(verifier), expiresAt: new Date(Date.now() + 5 * 60_000) }
    });
    const query = new URLSearchParams({
      appid: officialApp(),
      redirect_uri: officialOrigin() + "/",
      response_type: "code",
      scope: "snsapi_base",
      state
    });
    return ok({
      state,
      verifier,
      url: "https://open.weixin.qq.com/connect/oauth2/authorize?" + query + "#wechat_redirect"
    });
  }

  @Post("login")
  @Header("Cache-Control", "no-store")
  async login(@Body() input: { code?: string; state?: string; verifier?: string }) {
    const { state, code, verifier } = input ?? {};
    if (
      !ready() ||
      typeof code !== "string" ||
      !/^[a-zA-Z0-9_-]{1,256}$/.test(code) ||
      typeof state !== "string" ||
      !/^[a-f0-9]{48}$/.test(state) ||
      typeof verifier !== "string" ||
      !/^[a-f0-9]{64}$/.test(verifier)
    )
      return fail("无效授权，请重新登录");
    const used = await this.db.webLoginState.deleteMany({
      where: { state, proof: digest(verifier), expiresAt: { gt: new Date() } }
    });
    if (used.count !== 1) return fail("授权已失效，请重新登录");
    const appId = officialApp();
    const query = new URLSearchParams({
      appid: appId,
      secret: secret()!,
      code,
      grant_type: "authorization_code"
    });
    const wx = await httpsJson<{ openid?: string; errcode?: number }>(
      "https://api.weixin.qq.com/sns/oauth2/access_token?" + query
    ).catch(() => null);
    if (!wx?.openid || wx.errcode || !/^[a-zA-Z0-9_-]{1,128}$/.test(wx.openid))
      return fail("微信授权未完成，请重新登录");
    // 服务号独立账号，绝不按昵称、手机号或另一应用的 OpenID 合并。
    const openId = wx.openid,
      key = digest(appId + ":" + openId);
    const identity = await this.db.officialIdentity
      .upsert({
        where: { key },
        update: {},
        create: { key, openId, appId, user: { create: { role: "USER" } } },
        include: { user: { select: { role: true } } }
      })
      .catch(async (e: { code?: string }) => {
        if (e.code !== "P2002") throw e;
        return this.db.officialIdentity.findUniqueOrThrow({
          where: { key },
          include: { user: { select: { role: true } } }
        });
      });
    const role = identity.user.role === "WORKER" ? "worker" : "user";
    const issued = this.tokens.issueTokens(identity.userId, role, "official");
    await this.db.refreshToken.create({
      data: {
        userId: identity.userId,
        tokenHash: digest(issued.refreshToken),
        expiresAt: new Date(Date.now() + 1000 * this.tokens.getRefreshExpiresInSec())
      }
    });
    return ok({ ...issued, role });
  }
}
