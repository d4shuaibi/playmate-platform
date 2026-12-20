import {
  Body,
  Controller,
  Get,
  Patch,
  Post,
  Req,
  UnauthorizedException,
  UploadedFile,
  UseGuards,
  UseInterceptors
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import type { Request } from "express";
import { MiniAuthGuard } from "../auth/mini-auth.guard";
import type { MiniAccessPayload } from "../auth/mini-auth.guard";
import { resolvePublicBase } from "../../lib/public-base";
import { CosStorageService } from "../files/cos-storage.service";
import { FilesService } from "../files/files.service";
import { MiniMeService } from "./mini-me.service";

type RequestWithMini = Request & { miniAuth?: MiniAccessPayload };

/**
 * 小程序「我的」聚合：资料、余额、订单统计。
 * GET /api/mini/me（需登录）
 */
@Controller("mini/me")
@UseGuards(MiniAuthGuard)
export class MiniMeController {
  constructor(
    private readonly miniMeService: MiniMeService,
    private readonly cosStorage: CosStorageService,
    private readonly filesService: FilesService
  ) {}

  @Post("orders/read")
  async markOrdersRead(@Req() req: RequestWithMini, @Body() body: { items?: unknown }) {
    const userId = req.miniAuth?.sub;
    if (!userId) throw new UnauthorizedException();
    return this.miniMeService.markOrdersRead(userId, body?.items);
  }

  @Get()
  async getMe(@Req() req: RequestWithMini) {
    const userId = req.miniAuth?.sub;
    if (!userId) throw new UnauthorizedException();
    return this.miniMeService.getMe(userId);
  }

  /** PATCH /api/mini/me：更新昵称 / 头像 */
  @Patch()
  async updateProfile(
    @Req() req: RequestWithMini,
    @Body() body: { nickname?: string; avatarUrl?: string }
  ) {
    const userId = req.miniAuth?.sub;
    if (!userId) throw new UnauthorizedException();
    return this.miniMeService.updateProfile(userId, {
      nickname: typeof body?.nickname === "string" ? body.nickname : undefined,
      avatarUrl: typeof body?.avatarUrl === "string" ? body.avatarUrl : undefined
    });
  }

  /**
   * POST /api/mini/me/avatar/upload-url
   * 返回对象存储直传凭证（mode=cos）；云存储不可用时返回 mode=direct，
   * 由前端回退到 /api/mini/me/avatar/upload 持久化上传。
   */
  @Post("avatar/upload-url")
  async createAvatarUploadUrl(@Req() req: RequestWithMini, @Body() body: { filename?: string }) {
    if (!req.miniAuth?.sub) throw new UnauthorizedException();
    if (!this.cosStorage.isEnabled()) {
      return { code: 0, message: "ok", data: { mode: "direct" as const } };
    }

    const meta = await this.cosStorage.createUploadMeta(body?.filename || "avatar");
    const token = Buffer.from(meta.fileId, "utf8").toString("base64url");
    return {
      code: 0,
      message: "ok",
      data: {
        mode: "cos" as const,
        uploadUrl: meta.uploadUrl,
        formFields: meta.formFields,
        fileId: meta.fileId,
        accessUrl: `${resolvePublicBase(req)}/api/files/cos/${token}`
      }
    };
  }

  /**
   * POST /api/mini/me/avatar/upload
   * multipart/form-data: file=<binary>。无云存储时写入持久化图片表，返回 { url }。
   */
  @Post("avatar/upload")
  @UseInterceptors(FileInterceptor("file", { limits: { fileSize: 5 * 1024 * 1024 } }))
  async uploadAvatar(
    @Req() req: RequestWithMini,
    @UploadedFile()
    file?: { buffer: Buffer; mimetype?: string; originalname?: string }
  ) {
    if (!req.miniAuth?.sub) throw new UnauthorizedException();
    if (!file) return { code: 400, message: "missing file", data: null };

    const saved = await this.filesService.savePublicImage(file.buffer);
    return {
      code: 0,
      message: "ok",
      data: { url: `${resolvePublicBase(req)}/api/files/avatars/${saved.id}` }
    };
  }
}
