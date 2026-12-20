import {
  Body,
  Controller,
  Get,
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
import { type MiniAccessPayload } from "../auth/mini-auth.guard";
import { FilesService } from "../files/files.service";
import { WorkerService } from "./worker.service";

type RequestWithMini = Request & {
  miniAuth?: MiniAccessPayload;
};

@Controller("mini/worker-join")
export class WorkerMiniController {
  constructor(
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
      realName: body?.realName ?? "",
      age: Number(body?.age),
      phone: body?.phone ?? "",
      idNo: body?.idNo ?? "",
      idCardFrontUrl: body?.idCardFrontUrl ?? "",
      idCardBackUrl: body?.idCardBackUrl ?? "",
      assessmentType: body?.assessmentType
    });
  }

  // 兼容已有客户端，证件照只走受保护的存储。
  @Post("id-card/upload-url")
  @UseGuards(MiniAuthGuard)
  async createIdCardUploadUrl() {
    return { code: 0, message: "ok", data: { mode: "direct" as const } };
  }

  @Post("id-card/upload")
  @UseGuards(MiniAuthGuard)
  @UseInterceptors(FileInterceptor("file", { limits: { fileSize: 5 * 1024 * 1024 } }))
  async uploadIdCard(@Req() req: RequestWithMini, @UploadedFile() file?: { buffer: Buffer }) {
    if (!req.miniAuth?.sub) throw new UnauthorizedException();
    if (!file) return { code: 400, message: "请选择证件照", data: null };
    return {
      code: 0,
      message: "ok",
      data: await this.filesService.saveDocument(req.miniAuth.sub, file.buffer)
    };
  }
}
