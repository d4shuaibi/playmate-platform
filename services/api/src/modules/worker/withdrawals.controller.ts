import {
  Controller,
  Get,
  Post,
  Req,
  Res,
  Query,
  Param,
  Body,
  UseGuards,
  UseInterceptors,
  UploadedFile,
  Header,
  ForbiddenException,
  BadRequestException,
  NotFoundException
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import type { Response } from "express";
import sharp from "sharp";
import { PrismaService } from "../../prisma/prisma.service";
import { AdminAuthGuard } from "../auth/admin-auth.guard";
import type { AdminAccessPayload } from "../auth/admin-auth.types";
import { AdminPermissionGuard } from "../auth/admin-permission.guard";
import { RequireAdminPermissions } from "../auth/admin-permission.decorator";
import { MiniAuthGuard, type MiniAccessPayload } from "../auth/mini-auth.guard";
import { WorkerRoleGuard } from "../auth/worker-role.guard";
import { WithdrawalsService } from "./withdrawals.service";
type Staff = { adminAuth: AdminAccessPayload };
type Mini = { miniAuth: MiniAccessPayload };
function staff(req: Staff) {
  if (!["owner", "admin"].includes(req.adminAuth.role))
    throw new ForbiddenException("仅老板和管理员可办理提现");
  return req.adminAuth.sub;
}
const ok = <T>(data: T) => ({ code: 0, message: "ok", data });
@Controller("mini/earnings")
@UseGuards(MiniAuthGuard)
export class EarningsController {
  constructor(private readonly service: WithdrawalsService) {}
  @Get()
  @Header("Cache-Control", "private, no-store")
  async wallet(@Req() req: Mini) {
    return ok(await this.service.wallet(req.miniAuth.sub));
  }
  @Post()
  @UseGuards(WorkerRoleGuard)
  async submit(@Req() req: Mini, @Body() body: { version: string }) {
    return ok(await this.service.submit(req.miniAuth.sub, body?.version));
  }
}

@Controller("finance")
@UseGuards(AdminAuthGuard, AdminPermissionGuard)
@RequireAdminPermissions("worker.write")
export class FinanceController {
  constructor(
    private readonly service: WithdrawalsService,
    private readonly prisma: PrismaService
  ) {}
  @Get()
  @Header("Cache-Control", "private, no-store")
  async list(@Req() req: Staff, @Query("compact") compact?: string) {
    staff(req);
    return ok(await this.service.list(compact === "1"));
  }
  @Get("requests/:id/lines")
  @Header("Cache-Control", "private, no-store")
  async lines(@Req() req: Staff, @Param("id") id: string) {
    staff(req);
    const row = await this.prisma.workerWithdrawal.findUnique({
      where: { id },
      select: { lines: true }
    });
    if (!row) throw new NotFoundException("申请不存在");
    return ok(row.lines);
  }
  @Get("workers/:id")
  @Header("Cache-Control", "private, no-store")
  async wallet(@Req() req: Staff, @Param("id") id: string) {
    staff(req);
    const view = await this.service.wallet(id);
    const receipts = await this.prisma.workerDeposit.findMany({ where: { userId: id } });
    return ok({ ...view, receipts });
  }
  @Post("workers/:id/deposit")
  async deposit(
    @Req() req: Staff,
    @Param("id") id: string,
    @Body() body: { amount: number; reference: string }
  ) {
    return ok(await this.service.register(id, body?.amount, body?.reference, staff(req)));
  }
  @Post(":id/review")
  async review(
    @Req() req: Staff,
    @Param("id") id: string,
    @Body() body: { action: string; reason?: string }
  ) {
    return ok(await this.service.process(id, staff(req), body?.action, body?.reason));
  }
  @Post(":id/proof")
  @UseInterceptors(FileInterceptor("file", { limits: { fileSize: 5 * 1024 * 1024 } }))
  async pay(@Req() req: Staff, @Param("id") id: string, @UploadedFile() file?: { buffer: Buffer }) {
    const who = staff(req);
    if (!file) throw new BadRequestException("请上传转账凭证");
    let bytes: Buffer;
    try {
      const input = sharp(file.buffer, { limitInputPixels: 25000000 });
      const meta = await input.metadata();
      if (!["jpeg", "png", "webp"].includes(meta.format ?? "")) throw new Error();
      bytes = await input
        .rotate()
        .resize({ width: 2400, height: 2400, fit: "inside", withoutEnlargement: true })
        .jpeg({ quality: 92 })
        .toBuffer();
    } catch {
      throw new BadRequestException("请上传有效的 JPG、PNG 或 WebP 图片");
    }
    return ok(await this.service.process(id, who, "paid", undefined, bytes));
  }
  @Get(":id/proof")
  @Header("Cache-Control", "private, no-store")
  async proof(@Req() req: Staff, @Param("id") id: string, @Res() res: Response) {
    staff(req);
    const proof = await this.prisma.workerPayoutProof.findUnique({ where: { withdrawalId: id } });
    if (!proof) throw new NotFoundException("凭证不存在");
    res.type("image/jpeg").send(Buffer.from(proof.content));
  }
}
