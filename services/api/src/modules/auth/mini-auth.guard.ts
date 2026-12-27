import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from "@nestjs/common";
import { type Request } from "express";
import { AuthTokenService } from "./auth-token.service";

export type MiniAccessPayload = {
  sub: string;
  role: "user" | "worker";
  channel?: "official";
  typ: "access";
  iat?: number;
  exp?: number;
};

type RequestWithMini = Request & {
  miniAuth?: MiniAccessPayload;
};

@Injectable()
export class MiniAuthGuard implements CanActivate {
  constructor(private readonly tokenService: AuthTokenService) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<RequestWithMini>();
    const authorization = request.headers?.authorization;
    if (!authorization || !authorization.startsWith("Bearer ")) {
      throw new UnauthorizedException("Missing or invalid authorization header");
    }
    const token = authorization.slice("Bearer ".length).trim();
    if (!token) {
      throw new UnauthorizedException("Missing access token");
    }
    try {
      request.miniAuth = this.tokenService.verifyAccessToken(token);
    } catch {
      // 过期、签名无效和误用 refresh token 都需要客户端重新认证。
      throw new UnauthorizedException("登录凭证无效或已过期");
    }
    return true;
  }
}
