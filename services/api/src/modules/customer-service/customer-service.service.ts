import { isTemporaryImage } from "../files/image-url";
import { Injectable } from "@nestjs/common";
import { createHash, randomBytes } from "crypto";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../../prisma/prisma.service";
import {
  CustomerServicePresenceStatus,
  CustomerServiceAgent,
  MiniCustomerServiceAgentDto
} from "./customer-service.types";

type ApiEnvelope<T> =
  | { code: 0; message: string; data: T }
  | { code: number; message: string; data: null };

type ListFilters = {
  keyword?: string;
  disabled?: boolean;
  page?: number;
  pageSize?: number;
};

type CreateAgentRequest = {
  loginName?: string;
  resetLogin?: boolean;
  nickname: string;
  wechatId: string;
  avatarUrl: string;
  wechatQrUrl: string;
};

type UpdateAgentRequest = Partial<CreateAgentRequest> & {
  disabled?: boolean;
};

const normalizeKeyword = (value: string | undefined): string => {
  return (value ?? "").trim().toLowerCase();
};

const createAgentId = async (tx: Prisma.TransactionClient) => {
  for (let attempt = 0; attempt < 8; attempt++) {
    const id = "CS-" + Math.floor(1000 + Math.random() * 9000);
    if (!(await tx.customerServiceAgent.findUnique({ where: { id }, select: { id: true } })))
      return id;
  }
  return "CS-" + randomBytes(6).toString("hex");
};

const includeLogin = {
  loginAccount: { select: { username: true, status: true, temporaryPasswordExpiresAt: true } }
} as const;
const mapRowToAgent = (row: {
  loginAccount?: {
    username: string;
    status: "active" | "disabled";
    temporaryPasswordExpiresAt: Date | null;
  } | null;
  id: string;
  nickname: string;
  wechatId: string;
  disabled: boolean;
  avatarUrl: string;
  wechatQrUrl: string;
  createdAt: Date;
}): CustomerServiceAgent => ({
  loginAccount: row.loginAccount
    ? {
        ...row.loginAccount,
        temporaryPasswordExpiresAt:
          row.loginAccount.temporaryPasswordExpiresAt?.toISOString() ?? null
      }
    : null,
  id: row.id,
  nickname: row.nickname,
  wechatId: row.wechatId,
  disabled: row.disabled,
  avatarUrl: row.avatarUrl,
  wechatQrUrl: row.wechatQrUrl,
  createdAt: row.createdAt.toISOString().slice(0, 10)
});

@Injectable()
export class CustomerServiceService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * 小程序端可见客服列表：仅未禁用账号；附带 presence（确定性映射，刷新间隙保持稳定）。
   */
  public async listAgentsForMini(): Promise<
    ApiEnvelope<{ items: MiniCustomerServiceAgentDto[]; total: number }>
  > {
    const rows = await this.prisma.customerServiceAgent.findMany({
      where: { disabled: false },
      orderBy: { createdAt: "desc" }
    });

    const cycle: CustomerServicePresenceStatus[] = ["online", "busy", "offline"];
    const labels: Record<CustomerServicePresenceStatus, string> = {
      online: "在线",
      busy: "忙碌中",
      offline: "离线"
    };

    const items: MiniCustomerServiceAgentDto[] = rows.map((agent) => {
      const hash = agent.id.split("").reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
      const presenceStatus = cycle[Math.abs(hash) % cycle.length];
      return {
        id: agent.id,
        nickname: agent.nickname,
        wechatId: agent.wechatId,
        avatarUrl: agent.avatarUrl,
        wechatQrUrl: agent.wechatQrUrl,
        presenceStatus,
        presenceLabel: labels[presenceStatus]
      };
    });

    return {
      code: 0,
      message: "ok",
      data: {
        items,
        total: items.length
      }
    };
  }

  public async listAgents(
    filters: ListFilters
  ): Promise<ApiEnvelope<{ items: CustomerServiceAgent[]; total: number }>> {
    const keywordRaw = normalizeKeyword(filters.keyword);
    const pageSize = Math.max(1, Math.min(100, Math.floor(filters.pageSize ?? 10)));
    const page = Math.max(1, Math.floor(filters.page ?? 1));

    const where: Prisma.CustomerServiceAgentWhereInput = {
      ...(filters.disabled !== undefined ? { disabled: filters.disabled } : {}),
      ...(keywordRaw.length > 0
        ? {
            OR: [
              { nickname: { contains: keywordRaw } },
              { id: { contains: keywordRaw } },
              { wechatId: { contains: keywordRaw } }
            ]
          }
        : {})
    };

    const [total, rows] = await this.prisma.$transaction([
      this.prisma.customerServiceAgent.count({ where }),
      this.prisma.customerServiceAgent.findMany({
        where,
        orderBy: { createdAt: "desc" },
        include: includeLogin,
        skip: (page - 1) * pageSize,
        take: pageSize
      })
    ]);

    return {
      code: 0,
      message: "ok",
      data: {
        items: rows.map(mapRowToAgent),
        total
      }
    };
  }

  public async getAgent(id: string): Promise<ApiEnvelope<CustomerServiceAgent>> {
    const row = await this.prisma.customerServiceAgent.findUnique({
      where: { id },
      include: includeLogin
    });
    return row
      ? { code: 0, message: "ok", data: mapRowToAgent(row) }
      : { code: 404, message: "客服不存在", data: null };
  }

  createAgent(body: CreateAgentRequest, owner = false) {
    return this.saveAgent(null, body, owner);
  }

  updateAgent(id: string, body: UpdateAgentRequest, owner = false) {
    return this.saveAgent(id, body, owner);
  }

  private async saveAgent(
    id: string | null,
    body: UpdateAgentRequest,
    owner: boolean
  ): Promise<ApiEnvelope<CustomerServiceAgent>> {
    const opening = body.loginName !== undefined;
    const reset = body.resetLogin === true;
    if ((opening || reset) && !owner)
      return { code: 403, message: "只有老板可以管理后台账号", data: null };
    const username = typeof body.loginName === "string" ? body.loginName.trim().toLowerCase() : "";
    if (opening && (!/^[a-z0-9_.-]{3,32}$/.test(username) || reset))
      return {
        code: 400,
        message: "登录名请使用 3 至 32 位字母、数字、点、下划线或短横线",
        data: null
      };
    if (!id && reset) return { code: 400, message: "新客服无法重置密码", data: null };
    const fields = {
      nickname: body.nickname?.trim(),
      wechatId: body.wechatId?.trim(),
      avatarUrl: body.avatarUrl?.trim(),
      wechatQrUrl: body.wechatQrUrl?.trim()
    };
    if ([fields.avatarUrl, fields.wechatQrUrl].some((url) => url && isTemporaryImage(url)))
      return { code: 400, message: "客服头像或二维码使用了临时地址，请重新上传", data: null };
    if (Object.values(fields).some((v) => v === "" || (!id && !v)))
      return { code: 400, message: "请完整填写客服资料", data: null };
    try {
      return await this.prisma.$transaction(async (tx) => {
        const agent = id
          ? await tx.customerServiceAgent.update({
              where: { id },
              data: { ...fields, disabled: body.disabled }
            })
          : await tx.customerServiceAgent.create({
              data: {
                id: await createAgentId(tx),
                nickname: fields.nickname!,
                wechatId: fields.wechatId!,
                avatarUrl: fields.avatarUrl!,
                wechatQrUrl: fields.wechatQrUrl!
              }
            });
        let initialPassword: string | undefined;
        if (opening || reset) {
          if (agent.disabled) throw new Error("AGENT_DISABLED");
          initialPassword = randomBytes(15).toString("base64url");
          const secret = {
            passwordHash: createHash("sha256").update(initialPassword).digest("hex"),
            temporaryPasswordExpiresAt: new Date(Date.now() + 86400000)
          };
          if (opening) {
            await tx.adminAccount.create({
              data: {
                ...secret,
                agentId: agent.id,
                displayName: agent.nickname,
                username,
                role: "customer_service"
              }
            });
          } else {
            const result = await tx.adminAccount.updateMany({
              where: { agentId: agent.id, role: "customer_service", status: "active" },
              data: { ...secret, sessionVersion: { increment: 1 } }
            });
            if (!result.count) throw new Error("ACCOUNT_INACTIVE");
          }
        }
        const row = await tx.customerServiceAgent.findUniqueOrThrow({
          where: { id: agent.id },
          include: includeLogin
        });
        return {
          code: 0,
          message: "ok",
          data: { ...mapRowToAgent(row), ...(initialPassword ? { initialPassword } : {}) }
        };
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError) {
        if (error.code === "P2002")
          return { code: 409, message: "登录名已占用或客服已关联账号，请刷新后检查", data: null };
        if (error.code === "P2025") return { code: 404, message: "客服不存在", data: null };
      }
      if (error instanceof Error && error.message === "AGENT_DISABLED")
        return { code: 409, message: "请先启用客服", data: null };
      if (error instanceof Error && error.message === "ACCOUNT_INACTIVE")
        return { code: 409, message: "请先确认后台账号已经开通并启用", data: null };
      throw error;
    }
  }

  async disableAgent(
    id: string,
    syncLogin = false,
    owner = false
  ): Promise<ApiEnvelope<{ success: true }>> {
    if (syncLogin && !owner) return { code: 403, message: "只有老板可以停用后台账号", data: null };
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.customerServiceAgent.update({ where: { id }, data: { disabled: true } });
        if (syncLogin)
          await tx.adminAccount.updateMany({
            where: { agentId: id, role: "customer_service" },
            data: { status: "disabled", sessionVersion: { increment: 1 } }
          });
      });
      return { code: 0, message: "ok", data: { success: true } };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025")
        return { code: 404, message: "客服不存在", data: null };
      throw error;
    }
  }

  public async enableAgent(id: string): Promise<ApiEnvelope<{ success: true }>> {
    try {
      await this.prisma.customerServiceAgent.update({
        where: { id },
        data: { disabled: false }
      });
      return { code: 0, message: "ok", data: { success: true } };
    } catch {
      return { code: 404, message: "agent not found", data: null };
    }
  }
}
