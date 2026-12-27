import { createSecretKey, randomUUID } from "node:crypto";
import { Injectable } from "@nestjs/common";
import jwt, { type JwtPayload } from "jsonwebtoken";

type AppRole = "user" | "worker";

type AccessTokenPayload = JwtPayload & {
  sub: string;
  role: AppRole;
  channel?: "official";
  typ: "access";
};

type RefreshTokenPayload = JwtPayload & {
  sub: string;
  role: AppRole;
  channel?: "official";
  typ: "refresh";
};

export type IssuedTokenBundle = {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  tokenType: "Bearer";
};

const parseExpireToSeconds = (value: string) => {
  const trimmed = value.trim();
  const matched = /^(\d+)([smhd])?$/.exec(trimmed);
  if (!matched) return 7200;
  const amount = Number(matched[1]);
  const unit = matched[2] ?? "s";
  if (!Number.isFinite(amount) || amount <= 0) return 7200;
  if (unit === "s") return amount;
  if (unit === "m") return amount * 60;
  if (unit === "h") return amount * 60 * 60;
  return amount * 60 * 60 * 24;
};

@Injectable()
export class AuthTokenService {
  // 复用解析后的签名密钥，每个请求仍独立验证签名和过期时间。
  private readonly signingKey;
  private readonly tokenSecret: string =
    process.env.JWT_SECRET?.trim() ||
    (process.env.NODE_ENV === "production"
      ? ""
      : process.env.WECHAT_MINI_SECRET?.trim() || "dev-playmate-jwt");
  constructor() {
    if (!this.tokenSecret) throw new Error("请配置 JWT_SECRET");
    this.signingKey = createSecretKey(Buffer.from(this.tokenSecret));
  }

  private readonly accessExpiresInRaw = process.env.JWT_ACCESS_EXPIRES_IN?.trim() || "2h";
  private readonly refreshExpiresInRaw = process.env.JWT_REFRESH_EXPIRES_IN?.trim() || "30d";

  private readonly accessExpiresInSec = parseExpireToSeconds(this.accessExpiresInRaw);
  private readonly refreshExpiresInSec = parseExpireToSeconds(this.refreshExpiresInRaw);

  getRefreshExpiresInSec() {
    return this.refreshExpiresInSec;
  }

  issueTokens(userId: string, role: AppRole, channel?: "official"): IssuedTokenBundle {
    const accessPayload: Omit<AccessTokenPayload, "iat" | "exp"> = {
      sub: userId,
      channel,
      role,
      typ: "access"
    };
    const refreshPayload: Omit<RefreshTokenPayload, "iat" | "exp"> = {
      sub: userId,
      channel,
      role,
      typ: "refresh"
    };

    const accessToken = jwt.sign(accessPayload, this.signingKey, {
      expiresIn: this.accessExpiresInSec
    });
    const refreshToken = jwt.sign(refreshPayload, this.signingKey, {
      jwtid: randomUUID(),
      expiresIn: this.refreshExpiresInSec
    });

    return {
      accessToken,
      refreshToken,
      expiresIn: this.accessExpiresInSec,
      tokenType: "Bearer"
    };
  }

  verifyAccessToken(token: string): AccessTokenPayload {
    const payload = jwt.verify(token, this.signingKey) as AccessTokenPayload;
    if (payload.typ !== "access" || typeof payload.sub !== "string") {
      throw new Error("Invalid access token");
    }
    if (payload.role !== "user" && payload.role !== "worker") {
      throw new Error("Invalid access token role");
    }
    return payload;
  }

  verifyRefreshToken(token: string): RefreshTokenPayload {
    const payload = jwt.verify(token, this.signingKey) as RefreshTokenPayload;
    if (payload.typ !== "refresh" || typeof payload.sub !== "string") {
      throw new Error("Invalid refresh token");
    }
    if (payload.role !== "user" && payload.role !== "worker") {
      throw new Error("Invalid refresh token role");
    }
    return payload;
  }
}
