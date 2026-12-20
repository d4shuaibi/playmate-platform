import {
  Body,
  Controller,
  Get,
  Header,
  NotFoundException,
  Param,
  Post,
  Req,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { type Request, type Response } from "express";
import { AdminAuthGuard } from "../auth/admin-auth.guard";
import { AdminPermissionGuard } from "../auth/admin-permission.guard";
import { RequireAdminPermissions } from "../auth/admin-permission.decorator";
import { FilesService } from "./files.service";
import { CosStorageService } from "./cos-storage.service";

@Controller("files")
export class FilesController {
  constructor(
    private readonly filesService: FilesService,
    private readonly cosStorage: CosStorageService
  ) {}

  /**
   * POST /api/files/upload-url
   * 返回对象存储直传凭证（mode=cos）；云托管对象存储不可用时返回 mode=direct，
   * 商品图片走 /api/files/product-image 持久化接口，其他上传保留原流程。
   */
  @Post("upload-url")
  @UseGuards(AdminAuthGuard, AdminPermissionGuard)
  @RequireAdminPermissions("customer_service.write")
  async createUploadUrl(@Body() body: { filename?: string }, @Req() req: Request) {
    if (!this.cosStorage.isEnabled()) {
      return { code: 0, message: "ok", data: { mode: "direct" as const } };
    }

    const meta = await this.cosStorage.createUploadMeta(body?.filename || "file");
    const token = Buffer.from(meta.fileId, "utf8").toString("base64url");
    return {
      code: 0,
      message: "ok",
      data: {
        mode: "cos" as const,
        uploadUrl: meta.uploadUrl,
        formFields: meta.formFields,
        fileId: meta.fileId,
        accessUrl: `${this.publicBase(req)}/api/files/cos/${token}`
      }
    };
  }

  /**
   * GET /api/files/cos/:token
   * token 为 base64url(cloud fileId)。换取临时下载直链并 302 跳转，作为稳定展示地址。
   */
  @Post("documents/:ownerId")
  @UseGuards(AdminAuthGuard, AdminPermissionGuard)
  @RequireAdminPermissions("worker.write")
  @UseInterceptors(FileInterceptor("file", { limits: { fileSize: 5 * 1024 * 1024 } }))
  async uploadDocument(
    @Param("ownerId") ownerId: string,
    @UploadedFile() file?: { buffer: Buffer }
  ) {
    if (!file) return { code: 400, message: "请选择证件照", data: null };
    return {
      code: 0,
      message: "ok",
      data: await this.filesService.saveDocument(ownerId, file.buffer)
    };
  }

  @Get("documents/:id")
  @UseGuards(AdminAuthGuard, AdminPermissionGuard)
  @RequireAdminPermissions("worker.write")
  @Header("Cache-Control", "private, no-store")
  async document(@Param("id") id: string, @Res() res: Response) {
    const doc = await this.filesService.readDocument(id);
    if (!doc) throw new NotFoundException();
    res.setHeader("Content-Type", doc.mimeType);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.send(Buffer.from(doc.content));
  }

  @Get("documents/legacy/:token")
  @UseGuards(AdminAuthGuard, AdminPermissionGuard)
  @RequireAdminPermissions("worker.write")
  async legacy(@Param("token") token: string, @Res() res: Response) {
    if (!(await this.filesService.isLegacyDocument(token))) throw new NotFoundException();
    res.setHeader("Cache-Control", "private, no-store");
    res.redirect(
      302,
      await this.cosStorage.getDownloadUrl(Buffer.from(token, "base64url").toString("utf8"))
    );
  }

  @Get("cos/:token")
  async redirectToCos(@Param("token") token: string, @Res() res: Response) {
    if (
      !/^[A-Za-z0-9_-]+$/.test(token) ||
      Buffer.from(token, "base64url").toString("base64url") !== token ||
      (await this.filesService.isLegacyDocument(token))
    )
      throw new NotFoundException();
    let fileId: string;
    try {
      fileId = Buffer.from(token, "base64url").toString("utf8");
    } catch {
      throw new NotFoundException("invalid file token");
    }
    const url = await this.cosStorage.getDownloadUrl(fileId);
    res.redirect(302, url);
  }

  @Post("product-image")
  @UseGuards(AdminAuthGuard, AdminPermissionGuard)
  @RequireAdminPermissions("product.write")
  @UseInterceptors(FileInterceptor("file", { limits: { fileSize: 5 * 1024 * 1024 } }))
  async uploadProductImage(
    @Req() req: Request,
    @UploadedFile() file?: { buffer: Buffer; originalname: string }
  ) {
    if (!file?.buffer.length) return { code: 400, message: "请选择商品图片", data: null };
    const image = await this.filesService.saveProductImage(file.buffer);
    return {
      code: 0,
      message: "ok",
      data: {
        ...image,
        originalName: file.originalname,
        url: this.publicBase(req) + "/api/files/products/" + image.id
      }
    };
  }

  @Get("products/:id")
  async productImage(@Param("id") id: string, @Res() res: Response) {
    const image = await this.filesService.readProductImage(id);
    if (!image) throw new NotFoundException("商品图片不存在");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    res.type(image.mimeType).send(Buffer.from(image.content));
  }

  /**
   * POST /api/files/upload
   * multipart/form-data: file=<binary>
   * 返回 { url }，前端可直接把该 url 提交给其它业务接口。
   */
  @Post("upload")
  @UseGuards(AdminAuthGuard, AdminPermissionGuard)
  @RequireAdminPermissions("customer_service.write")
  @UseInterceptors(FileInterceptor("file", { limits: { fileSize: 5 * 1024 * 1024 } }))
  async upload(
    @UploadedFile()
    file?: { buffer: Buffer; mimetype?: string; originalname?: string },
    @Req() req?: Request
  ) {
    if (!file) {
      return { code: 400, message: "missing file", data: null };
    }

    const saved = this.filesService.saveFile({
      buffer: file.buffer,
      mimeType: file.mimetype || "application/octet-stream",
      originalName: file.originalname || "file"
    });

    const url = `${this.publicBase(req)}/api/files/${encodeURIComponent(saved.id)}`;

    return {
      code: 0,
      message: "ok",
      data: {
        id: saved.id,
        url,
        originalName: saved.originalName,
        mimeType: saved.mimeType
      }
    };
  }

  /**
   * GET /api/files/:id
   * 这里用于本地联调简单回显上传文件（内存存储），生产环境建议接入对象存储。
   */
  @Get(":id")
  @Header("Cache-Control", "public, max-age=31536000, immutable")
  async getFile(@Param("id") id: string, @Res() res: Response) {
    const record = this.filesService.getFile(id);
    if (!record) {
      throw new NotFoundException("file not found");
    }
    res.setHeader("Content-Type", record.mimeType);
    res.setHeader("Content-Length", String(record.buffer.length));
    res.send(record.buffer);
  }

  @Get(":id/meta")
  async getMeta(@Param("id") id: string) {
    const record = this.filesService.getFile(id);
    if (!record) {
      throw new NotFoundException("file not found");
    }
    return {
      code: 0,
      message: "ok",
      data: {
        id: record.id,
        originalName: record.originalName,
        mimeType: record.mimeType,
        createdAt: record.createdAt
      }
    };
  }

  /** 依据反代头推断对外可访问的 origin（协议 + host），用于拼接文件访问地址。 */
  private publicBase(req?: Request): string {
    const host = req?.headers?.host ?? "localhost:3000";
    const forwarded = req?.headers?.["x-forwarded-proto"];
    const protocol = (Array.isArray(forwarded) ? forwarded[0] : forwarded) ?? "http";
    return `${protocol}://${host}`;
  }
}
