import { createSecretKey } from "node:crypto";
import { Injectable, UnauthorizedException } from "@nestjs/common";
import { createHash, randomBytes, randomUUID, timingSafeEqual } from "crypto";
import jwt from "jsonwebtoken";
import { PrismaService } from "../../prisma/prisma.service";
import {
  type AdminAccessPayload,
  type AdminAccount,
  type AdminAuthProfile,
  type AdminPermission,
  type AdminRefreshPayload,
  type AdminRole
} from "./admin-auth.types";

type AdminChallengeData = {
  challengeId: string;
  nonce: string;
  expiresIn: number;
};

type AdminLoginRequest = {
  username: string;
  challengeId: string;
  proof: string;
  newPasswordHash?: string;
};

type AdminRefreshRequest = {
  refreshToken: string;
};

type AdminLogoutRequest = {
  refreshToken: string;
};

type AdminTokenBundle = {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  tokenType: "Bearer";
};

type AdminAuthResponseData = AdminTokenBundle & {
  passwordChanged?: boolean;
  profile: AdminAuthProfile;
};

type AdminManagerItem = {
  role: AdminRole;
  id: string;
  name: string;
  username: string;
  status: "active" | "disabled";
  createdAt: string;
};

type AdminManagerCreateRequest = {
  role?: "customer_service" | "admin";
  name: string;
  username: string;
  passwordHash: string;
};

type AdminManagerUpdateRequest = {
  name?: string;
  passwordHash?: string;
};

type AdminManagerListFilters = {
  name?: string;
  status?: "active" | "disabled";
};

type ApiEnvelope<T> =
  | { code: 0; message: string; data: T }
  | { code: number; message: string; data: null };

type ChallengeRecord = {
  challengeId: string;
  username: string;
  nonce: string;
  expiresAt: number;
  used: boolean;
};

type RefreshRecord = {
  accountId: string;
  username: string;
  role: AdminRole;
  permissions: AdminPermission[];
  expiresAt: number;
  revokedAt?: number;
};

const DEFAULT_CHALLENGE_EXPIRES_IN_SEC = 120;
const DEFAULT_ADMIN_ACCESS_EXPIRES_IN_SEC = 30 * 60;
const DEFAULT_ADMIN_REFRESH_EXPIRES_IN_SEC = 7 * 24 * 60 * 60;

const parseExpireToSeconds = (value: string | undefined, fallbackSec: number) => {
  if (!value || value.trim().length === 0) return fallbackSec;
  const matched = /^(\d+)([smhd])?$/.exec(value.trim());
  if (!matched) return fallbackSec;
  const amount = Number(matched[1]);
  if (!Number.isFinite(amount) || amount <= 0) return fallbackSec;
  const unit = matched[2] ?? "s";
  if (unit === "s") return amount;
  if (unit === "m") return amount * 60;
  if (unit === "h") return amount * 60 * 60;
  return amount * 60 * 60 * 24;
};

const sha256Hex = (raw: string) => {
  return createHash("sha256").update(raw).digest("hex");
};

const safeCompareHex = (a: string, b: string) => {
  const bufA = Buffer.from(a, "hex");
  const bufB = Buffer.from(b, "hex");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
};

const normalizeUsername = (username: string) => {
  return username.trim().toLowerCase();
};

const isSha256Hex = (value: string) => {
  return /^[a-f0-9]{64}$/.test(value);
};

@Injectable()
export class AdminAuthService {
  private readonly challengeExpiresInSec = DEFAULT_CHALLENGE_EXPIRES_IN_SEC;
  private readonly accessExpiresInSec = parseExpireToSeconds(
    process.env.ADMIN_JWT_ACCESS_EXPIRES_IN,
    DEFAULT_ADMIN_ACCESS_EXPIRES_IN_SEC
  );
  private readonly refreshExpiresInSec = parseExpireToSeconds(
    process.env.ADMIN_JWT_REFRESH_EXPIRES_IN,
    DEFAULT_ADMIN_REFRESH_EXPIRES_IN_SEC
  );
  // 复用解析后的签名密钥，每个请求仍独立验证签名和过期时间。
  private readonly signingKey;
  private readonly tokenSecret =
    process.env.ADMIN_JWT_SECRET?.trim() ||
    process.env.JWT_SECRET?.trim() ||
    (process.env.NODE_ENV === "production" ? "" : "dev-playmate-admin-jwt");

  private readonly challenges = new Map<string, ChallengeRecord>();
  private readonly refreshTokens = new Map<string, RefreshRecord>();

  constructor(private readonly prisma: PrismaService) {
    if (!this.tokenSecret) throw new Error("请配置 ADMIN_JWT_SECRET 或 JWT_SECRET");
    this.signingKey = createSecretKey(Buffer.from(this.tokenSecret));
  }

  private resolveRolePermissions(role: AdminRole): AdminPermission[] {
    if (role === "owner") {
      return [
        "system_overview.view",
        "admin.manage",
        "dashboard.view",
        "product.read",
        "product.write",
        "order.read",
        "order.dispatch",
        "order.write",
        "worker.read",
        "worker.audit",
        "worker.write",
        "customer_service.read",
        "customer_service.write",
        "settings.read",
        "settings.write"
      ];
    }
    if (role === "admin") {
      return [
        "dashboard.view",
        "product.read",
        "product.write",
        "order.read",
        "order.dispatch",
        "order.write",
        "worker.read",
        "worker.audit",
        "worker.write",
        "customer_service.read",
        "customer_service.write",
        "settings.read",
        "settings.write"
      ];
    }
    return [
      "dashboard.view",
      "product.read",
      "order.read",
      "order.dispatch",
      "worker.read",
      "worker.audit"
    ];
  }

  private cleanExpiredState() {
    const now = Date.now();
    for (const [key, value] of this.challenges) {
      if (value.expiresAt <= now || value.used) this.challenges.delete(key);
    }
    for (const [key, value] of this.refreshTokens) {
      if (value.expiresAt <= now || value.revokedAt) this.refreshTokens.delete(key);
    }
  }

  private async findAccount(username: string): Promise<AdminAccount | null> {
    const normalized = normalizeUsername(username);
    const row = await this.prisma.adminAccount.findUnique({ where: { username: normalized } });
    if (!row) return null;
    return {
      id: row.id,
      username: row.username,
      displayName: row.displayName,
      passwordHash: row.passwordHash,
      sessionVersion: row.sessionVersion,
      temporaryPasswordExpiresAt: row.temporaryPasswordExpiresAt,
      role: row.role as AdminRole,
      permissions: this.resolveRolePermissions(row.role as AdminRole),
      status: row.status as "active" | "disabled",
      createdAt: row.createdAt.toISOString().slice(0, 10)
    };
  }

  private toProfile(account: AdminAccount): AdminAuthProfile {
    return {
      username: account.username,
      displayName: account.displayName,
      role: account.role,
      permissions: account.permissions
    };
  }

  private issueTokens(account: AdminAccount): AdminTokenBundle {
    const accessPayload: Omit<AdminAccessPayload, "iat" | "exp"> = {
      sub: account.username,
      role: account.role,
      permissions: account.permissions,
      accountId: account.id,
      version: account.sessionVersion,
      typ: "admin_access"
    };
    const refreshPayload: Omit<AdminRefreshPayload, "iat" | "exp"> = {
      sub: account.username,
      role: account.role,
      permissions: account.permissions,
      version: account.sessionVersion,
      typ: "admin_refresh"
    };

    const accessToken = jwt.sign(accessPayload, this.signingKey, {
      expiresIn: this.accessExpiresInSec
    });
    const refreshToken = jwt.sign(refreshPayload, this.signingKey, {
      expiresIn: this.refreshExpiresInSec
    });
    this.refreshTokens.set(sha256Hex(refreshToken), {
      accountId: account.id,
      username: account.username,
      role: account.role,
      permissions: account.permissions,
      expiresAt: Date.now() + this.refreshExpiresInSec * 1000
    });
    return {
      accessToken,
      refreshToken,
      expiresIn: this.accessExpiresInSec,
      tokenType: "Bearer"
    };
  }

  private verifyAccessToken(accessToken: string): AdminAccessPayload {
    let payload: AdminAccessPayload;
    try {
      payload = jwt.verify(accessToken, this.signingKey) as AdminAccessPayload;
    } catch {
      throw new UnauthorizedException("Access token invalid or expired");
    }
    if (payload.typ !== "admin_access" || typeof payload.sub !== "string") {
      throw new UnauthorizedException("Invalid admin access token");
    }
    return payload;
  }

  private verifyRefreshToken(refreshToken: string): AdminRefreshPayload {
    let payload: AdminRefreshPayload;
    try {
      payload = jwt.verify(refreshToken, this.signingKey) as AdminRefreshPayload;
    } catch {
      throw new UnauthorizedException("Refresh token invalid or expired");
    }
    if (payload.typ !== "admin_refresh" || typeof payload.sub !== "string") {
      throw new UnauthorizedException("Invalid admin refresh token");
    }
    return payload;
  }

  async createChallenge(body: { username?: string }): Promise<ApiEnvelope<AdminChallengeData>> {
    this.cleanExpiredState();
    const username = normalizeUsername(body?.username ?? "");
    const challengeId = randomUUID();
    const nonce = randomBytes(16).toString("hex");
    this.challenges.set(challengeId, {
      challengeId,
      username,
      nonce,
      expiresAt: Date.now() + this.challengeExpiresInSec * 1000,
      used: false
    });

    return {
      code: 0,
      message: "ok",
      data: {
        challengeId,
        nonce,
        expiresIn: this.challengeExpiresInSec
      }
    };
  }

  async adminLogin(body: AdminLoginRequest): Promise<ApiEnvelope<AdminAuthResponseData>> {
    this.cleanExpiredState();
    const username = normalizeUsername(body?.username ?? "");
    const proof = (body?.proof ?? "").trim().toLowerCase();
    const challengeId = (body?.challengeId ?? "").trim();
    const challenge = this.challenges.get(challengeId);

    if (!username || !proof || !challengeId || !challenge) {
      return { code: 401, message: "Invalid username or password", data: null };
    }
    if (challenge.used || challenge.expiresAt <= Date.now() || challenge.username !== username) {
      return { code: 401, message: "Invalid username or password", data: null };
    }
    challenge.used = true;

    const account = await this.findAccount(username);
    if (!account) {
      return { code: 401, message: "Invalid username or password", data: null };
    }
    if (account.status !== "active") {
      return { code: 403, message: "登录失败，账号已经被禁用！", data: null };
    }

    const expectedProof = sha256Hex(`${account.passwordHash}.${challenge.nonce}`);
    const valid = safeCompareHex(expectedProof, proof);
    if (!valid) {
      return { code: 401, message: "Invalid username or password", data: null };
    }

    if (
      account.temporaryPasswordExpiresAt &&
      account.temporaryPasswordExpiresAt.getTime() <= Date.now()
    )
      return { code: 403, message: "初始密码已过期，请联系老板重置", data: null };
    if (account.temporaryPasswordExpiresAt && body.newPasswordHash === undefined)
      return { code: 428, message: "请先设置个人密码", data: null };
    if (body.newPasswordHash !== undefined) {
      const hash = body.newPasswordHash;
      if (
        typeof hash !== "string" ||
        !isSha256Hex(hash) ||
        hash.toLowerCase() === account.passwordHash
      )
        return { code: 400, message: "请使用与原密码不同的新密码", data: null };
      const updated = await this.prisma.adminAccount.updateMany({
        where: {
          id: account.id,
          status: "active",
          sessionVersion: account.sessionVersion,
          passwordHash: account.passwordHash
        },
        data: {
          passwordHash: hash.toLowerCase(),
          temporaryPasswordExpiresAt: null,
          sessionVersion: { increment: 1 }
        }
      });
      if (!updated.count) return { code: 409, message: "账号已变更，请重新登录", data: null };
      account.sessionVersion++;
    }
    const tokens = this.issueTokens(account);
    return {
      code: 0,
      message: "ok",
      data: {
        ...tokens,
        passwordChanged: body.newPasswordHash !== undefined,
        profile: this.toProfile(account)
      }
    };
  }

  async adminRefresh(body: AdminRefreshRequest): Promise<ApiEnvelope<AdminAuthResponseData>> {
    this.cleanExpiredState();
    const refreshToken = body?.refreshToken?.trim();
    if (!refreshToken) {
      return { code: 400, message: "Missing refresh token", data: null };
    }

    try {
      const payload = this.verifyRefreshToken(refreshToken);
      const tokenHash = sha256Hex(refreshToken);
      const record = this.refreshTokens.get(tokenHash);
      if (!record || record.revokedAt || record.expiresAt <= Date.now()) {
        return { code: 401, message: "Refresh token revoked or expired", data: null };
      }
      if (record.username !== payload.sub) {
        return { code: 401, message: "Refresh token revoked or expired", data: null };
      }

      const account = await this.findAccount(record.username);
      if (
        !account ||
        account.id !== record.accountId ||
        account.temporaryPasswordExpiresAt ||
        account.sessionVersion !== (payload.version ?? 0)
      ) {
        return { code: 401, message: "Account not found", data: null };
      }
      if (account.status !== "active") {
        return { code: 403, message: "登录失败，账号已经被禁用！", data: null };
      }

      record.revokedAt = Date.now();
      const tokens = this.issueTokens(account);
      return {
        code: 0,
        message: "ok",
        data: {
          ...tokens,
          profile: this.toProfile(account)
        }
      };
    } catch {
      return { code: 401, message: "Invalid refresh token", data: null };
    }
  }

  async adminLogout(body: AdminLogoutRequest): Promise<ApiEnvelope<{ success: true }>> {
    const refreshToken = body?.refreshToken?.trim();
    if (!refreshToken) {
      return { code: 400, message: "Missing refresh token", data: null };
    }
    const tokenHash = sha256Hex(refreshToken);
    const record = this.refreshTokens.get(tokenHash);
    if (record) {
      record.revokedAt = Date.now();
    }
    return {
      code: 0,
      message: "ok",
      data: { success: true }
    };
  }

  async listAdminManagers(
    filters: AdminManagerListFilters = {}
  ): Promise<ApiEnvelope<{ items: AdminManagerItem[] }>> {
    const rows = await this.prisma.adminAccount.findMany({
      where: {
        ...(filters.name ? { displayName: { contains: filters.name } } : {}),
        ...(filters.status ? { status: filters.status } : {})
      },
      orderBy: { createdAt: "asc" }
    });

    return {
      code: 0,
      message: "ok",
      data: {
        items: rows.map((row) => ({
          id: row.id,
          name: row.displayName,
          role: row.role,
          username: row.username,
          status: row.status as "active" | "disabled",
          createdAt: row.createdAt.toISOString().slice(0, 10)
        }))
      }
    };
  }

  async getAdminManager(id: string): Promise<ApiEnvelope<AdminManagerItem>> {
    const row = await this.prisma.adminAccount.findUnique({ where: { id } });
    if (!row) {
      return { code: 404, message: "Admin manager not found", data: null };
    }
    return {
      code: 0,
      message: "ok",
      data: {
        id: row.id,
        name: row.displayName,
        role: row.role,
        username: row.username,
        status: row.status as "active" | "disabled",
        createdAt: row.createdAt.toISOString().slice(0, 10)
      }
    };
  }

  async createAdminManager(
    body: AdminManagerCreateRequest
  ): Promise<ApiEnvelope<AdminManagerItem>> {
    const name = body?.name?.trim();
    const username = normalizeUsername(body?.username ?? "");
    const passwordHash = body?.passwordHash?.trim().toLowerCase() ?? "";
    if (!name || !username || !passwordHash) {
      return { code: 400, message: "Missing required fields", data: null };
    }
    if (!isSha256Hex(passwordHash)) {
      return { code: 400, message: "Invalid password hash", data: null };
    }
    if (await this.findAccount(username)) {
      return { code: 409, message: "Username already exists", data: null };
    }

    if (body.role !== undefined && body.role !== "admin" && body.role !== "customer_service")
      return { code: 400, message: "账号角色无效", data: null };
    const row = await this.prisma.adminAccount.create({
      data: {
        username,
        displayName: name,
        passwordHash,
        role: body.role ?? "admin",
        temporaryPasswordExpiresAt:
          body.role === "customer_service" ? new Date(Date.now() + 86400000) : null,
        status: "active"
      }
    });
    return {
      code: 0,
      message: "ok",
      data: {
        id: row.id,
        name: row.displayName,
        role: row.role,
        username: row.username,
        status: row.status as "active" | "disabled",
        createdAt: row.createdAt.toISOString().slice(0, 10)
      }
    };
  }

  async updateAdminManager(
    id: string,
    body: AdminManagerUpdateRequest
  ): Promise<ApiEnvelope<AdminManagerItem>> {
    const existing = await this.prisma.adminAccount.findUnique({ where: { id } });
    if (!existing) {
      return { code: 404, message: "Admin manager not found", data: null };
    }

    const nextName = body?.name?.trim();
    const nextPasswordHash = body?.passwordHash?.trim().toLowerCase();
    if (nextPasswordHash && !isSha256Hex(nextPasswordHash)) {
      return { code: 400, message: "Invalid password hash", data: null };
    }

    const row = await this.prisma.adminAccount.update({
      where: { id },
      data: {
        ...(nextName ? { displayName: nextName } : {}),
        ...(nextPasswordHash
          ? {
              passwordHash: nextPasswordHash,
              sessionVersion: { increment: 1 },
              temporaryPasswordExpiresAt:
                existing.role === "customer_service" ? new Date(Date.now() + 86400000) : null
            }
          : {})
      }
    });
    return {
      code: 0,
      message: "ok",
      data: {
        id: row.id,
        name: row.displayName,
        role: row.role,
        username: row.username,
        status: row.status as "active" | "disabled",
        createdAt: row.createdAt.toISOString().slice(0, 10)
      }
    };
  }

  async toggleAdminManagerStatus(
    id: string,
    status: "active" | "disabled"
  ): Promise<ApiEnvelope<AdminManagerItem>> {
    const existing = await this.prisma.adminAccount.findUnique({ where: { id } });
    if (!existing) {
      return { code: 404, message: "Admin manager not found", data: null };
    }
    if (existing.role === "owner" && status === "disabled")
      return { code: 400, message: "Cannot disable owner", data: null };

    const row = await this.prisma.adminAccount.update({
      where: { id },
      data: { status, sessionVersion: { increment: 1 } }
    });
    return {
      code: 0,
      message: "ok",
      data: {
        id: row.id,
        name: row.displayName,
        role: row.role,
        username: row.username,
        status: row.status as "active" | "disabled",
        createdAt: row.createdAt.toISOString().slice(0, 10)
      }
    };
  }

  async parseAccessToken(accessToken: string): Promise<AdminAccessPayload> {
    const payload = this.verifyAccessToken(accessToken);
    const account = await this.findAccount(payload.sub);
    if (
      !account ||
      account.id !== payload.accountId ||
      account.temporaryPasswordExpiresAt ||
      account.sessionVersion !== (payload.version ?? 0) ||
      account.status !== "active"
    )
      throw new UnauthorizedException("账号已变更，请重新登录");
    return { ...payload, role: account.role, permissions: account.permissions };
  }
}
