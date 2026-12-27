import sharp from "sharp";
import { Header } from "@nestjs/common";
import { scanCard } from "./card-ocr";
import { createDecipheriv, createHash, randomBytes } from "crypto";
import { BadRequestException, ServiceUnavailableException } from "@nestjs/common";
import { CosStorageService } from "../files/cos-storage.service";
import { wechatCloudEnvId } from "../../lib/wechat-openapi";
function documentPath(userId: string, secret: string) {
  return (
    "worker-documents/" +
    createHash("sha256")
      .update(userId + ":" + secret)
      .digest("hex") +
    ".bin"
  );
}
import {
  Body,
  Controller,
  Get,
  NotFoundException,
  Post,
  Query,
  Req,
  UnauthorizedException,
  UploadedFile,
  UseGuards,
  UseInterceptors
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import type { Request } from "express";
import { MiniAuthGuard } from "../auth/mini-auth.guard";
import { type MiniAccessPayload } from "../auth/mini-auth.guard";
import { FilesService } from "../files/files.service";
import { WorkerService } from "./worker.service";

type RequestWithMini = Request & {
  miniAuth?: MiniAccessPayload;
};

@Controller("mini/worker-join")
export class WorkerMiniController {
  constructor(
    private readonly storage: CosStorageService,
    private readonly workerService: WorkerService,
    private readonly filesService: FilesService
  ) {}

  /**
   * GET /api/mini/worker-join/assessment-options
   * 入驻考核类型（无需登录，与提交接口校验同源）
   */
  @Get("assessment-options")
  listAssessmentOptions() {
    return this.workerService.listAssessmentOptions();
  }

  /**
   * GET /api/mini/worker-join/progress
   * 返回当前登录用户的入驻申请状态（无申请返回 null）
   */
  @Get("progress")
  @UseGuards(MiniAuthGuard)
  async getProgress(@Req() req: RequestWithMini) {
    const userId = req.miniAuth?.sub ?? "";
    return this.workerService.getApplicationByUserId(userId);
  }

  /**
   * POST /api/mini/worker-join/apply
   */
  @Post("apply")
  @UseGuards(MiniAuthGuard)
  async apply(
    @Req() req: RequestWithMini,
    @Body()
    body: {
      workerNickname?: string;
      workerAvatar?: string;
      bio?: string;
      realName?: string;
      age?: number;
      phone?: string;
      idNo?: string;
      idCardFrontUrl?: string;
      idCardBackUrl?: string;
      assessmentType?: unknown;
    }
  ) {
    const userId = req.miniAuth?.sub ?? "";
    return this.workerService.submitApplication({
      userId,
      workerNickname: body?.workerNickname,
      workerAvatar: body?.workerAvatar,
      bio: body?.bio,
      realName: body?.realName ?? "",
      age: Number(body?.age),
      phone: body?.phone ?? "",
      idNo: body?.idNo ?? "",
      idCardFrontUrl: body?.idCardFrontUrl ?? "",
      idCardBackUrl: body?.idCardBackUrl ?? "",
      assessmentType: body?.assessmentType
    });
  }

  @Get("id-card/preview")
  @Header("Cache-Control", "private, no-store")
  @UseGuards(MiniAuthGuard)
  async previewIdCard(@Req() req: RequestWithMini, @Query("side") side?: string) {
    if (!req.miniAuth?.sub) throw new UnauthorizedException();
    if (side !== "front" && side !== "back") throw new BadRequestException("证件方向无效");
    const id = await this.workerService.getOwnCardRef(req.miniAuth.sub, side);
    if (!id) throw new NotFoundException("证件照片不存在");
    const doc = await this.filesService.readOwnedDocument(req.miniAuth.sub, id);
    if (!doc) throw new NotFoundException("证件照片不存在");
    // 仅下发去除元数据的缩略图，避免把数 MB 原图直接塞入云托管 JSON 响应。
    const preview = await sharp(doc.content, { limitInputPixels: 50_000_000 })
      .rotate()
      .resize({ width: 480, height: 320, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 78 })
      .toBuffer();
    return {
      code: 0,
      message: "ok",
      data: {
        mimeType: "image/jpeg",
        contentBase64: preview.toString("base64")
      }
    };
  }

  // 兼容已有客户端，证件照只走受保护的存储。
  @Post("id-card/upload-url")
  @UseGuards(MiniAuthGuard)
  createIdCardUploadUrl(@Req() req: RequestWithMini, @Body() body?: { mode?: string }) {
    if (!req.miniAuth?.sub) throw new UnauthorizedException();
    if (body?.mode !== "cloud") return { code: 0, message: "ok", data: { mode: "direct" } };
    if (!this.storage.isEnabled())
      throw new ServiceUnavailableException("未配置微信云存储读取服务");
    const secret = randomBytes(44).toString("hex");
    return {
      code: 0,
      message: "ok",
      data: { secret, cloudPath: documentPath(req.miniAuth.sub, secret) }
    };
  }

  private async importPhoto(userId: string, fileID: unknown, secret: unknown) {
    if (
      typeof secret !== "string" ||
      !/^[a-f0-9]{88}$/.test(secret) ||
      typeof fileID !== "string" ||
      !this.storage.isEnabled() ||
      !fileID.startsWith("cloud://" + wechatCloudEnvId() + ".") ||
      !/^cloud:\/\/[\w.-]+\/worker-documents\/[a-f0-9]{64}\.bin$/.test(fileID) ||
      !fileID.endsWith("/" + documentPath(userId, secret))
    )
      throw new BadRequestException("证件上传凭证无效");
    try {
      const url = await this.storage.getDownloadUrl(fileID);
      if (!url.startsWith("https://")) throw new Error();
      const response = await fetch(url, { signal: AbortSignal.timeout(15000), redirect: "error" });
      if (!response.ok || !response.body) throw new Error();
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let size = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > 5 * 1024 * 1024 + 16) {
          await reader.cancel();
          throw new Error();
        }
        chunks.push(value);
      }
      const encrypted = Buffer.concat(chunks);
      const material = Buffer.from(secret, "hex");
      const decipher = createDecipheriv(
        "aes-256-gcm",
        material.subarray(0, 32),
        material.subarray(32)
      );
      decipher.setAuthTag(encrypted.subarray(-16));
      return Buffer.concat([decipher.update(encrypted.subarray(0, -16)), decipher.final()]);
    } catch {
      throw new ServiceUnavailableException("云端证件读取失败，请重新上传");
    }
  }

  @Post("id-card/upload")
  @UseGuards(MiniAuthGuard)
  @UseInterceptors(FileInterceptor("file", { limits: { fileSize: 5 * 1024 * 1024 } }))
  async uploadIdCard(
    @Req() req: RequestWithMini,
    @UploadedFile() file?: { buffer: Buffer },
    @Body() body?: { fileID?: unknown; secret?: unknown; side?: unknown; consent?: unknown }
  ) {
    if (!req.miniAuth?.sub) throw new UnauthorizedException();
    if (body?.consent !== "yes" || (body.side !== "front" && body.side !== "back"))
      throw new BadRequestException("请更新小程序并同意识别身份证");
    const bytes =
      file?.buffer ?? (await this.importPhoto(req.miniAuth.sub, body?.fileID, body?.secret));
    if (!["image/jpeg", "image/png"].includes(this.filesService.imageType(bytes)))
      throw new BadRequestException("请上传 JPG 或 PNG 格式的身份证照片");
    const scan = await scanCard(req.miniAuth.sub, bytes, body.side);
    return {
      code: 0,
      message: "ok",
      data: { ...(await this.filesService.saveDocument(req.miniAuth.sub, bytes, scan)), scan }
    };
  }
}
