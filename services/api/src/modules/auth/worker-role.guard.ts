import { PrismaService } from "../../prisma/prisma.service";
import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from "@nestjs/common";
import type { Request } from "express";
import type { MiniAccessPayload } from "./mini-auth.guard";

type RequestWithMini = Request & { ledgerRevision?: number; miniAuth?: MiniAccessPayload };

// 登录凭证只记录签发时的身份。所有打手接口还要校验当前账号状态，不能缓存。
@Injectable()
export class WorkerRoleGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<RequestWithMini>();
    const { miniAuth } = req;
    if (!miniAuth?.sub) throw new ForbiddenException("worker role required");
    const account = await this.prisma.workerAccount.findUnique({
      where: { userId: miniAuth.sub },
      select: { ledgerRevision: true, status: true, joinStatus: true }
    });
    if (account?.status !== "active" || account.joinStatus !== "approved") {
      throw new ForbiddenException({
        code: 40301,
        message:
          account?.status === "disabled" ? "打手账号已禁用，请联系客服" : "当前账号暂无打手权限"
      });
    }
    // 仅在账号仍有效时允许客户端刷新过期的角色声明。
    if (miniAuth.role !== "worker") throw new ForbiddenException("worker role required");
    req.ledgerRevision = account.ledgerRevision;
    return true;
  }
}
