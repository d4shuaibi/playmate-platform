import type { CardScan } from "../worker/card-ocr";
import { PrismaService } from "../../prisma/prisma.service";
import { BadRequestException, Injectable } from "@nestjs/common";
import { createHash } from "crypto";

@Injectable()
export class FilesService {
  constructor(private readonly prisma: PrismaService) {}

  // 仅供公开展示的素材和头像使用，按内容去重，避免反复提交产生相同的图片。
  imageType(buffer: Buffer) {
    if (!buffer.length || buffer.length > 5 * 1024 * 1024)
      throw new BadRequestException("图片需在 5 MB 以内");
    const magic = buffer.subarray(0, 12).toString("hex");
    const mimeType = magic.startsWith("89504e470d0a1a0a")
      ? "image/png"
      : magic.startsWith("ffd8ff")
        ? "image/jpeg"
        : /^47494638(37|39)61/.test(magic)
          ? "image/gif"
          : /^52494646.{8}57454250/.test(magic)
            ? "image/webp"
            : null;
    if (!mimeType) throw new BadRequestException("请上传 JPG、PNG、GIF 或 WebP 图片");
    return mimeType;
  }

  async saveDocument(ownerId: string, buffer: Buffer, cardScan?: CardScan) {
    const file = await this.prisma.privateDocument.create({
      data: {
        ownerId,
        cardScan,
        mimeType: this.imageType(buffer),
        content: new Uint8Array(buffer)
      },
      select: { id: true }
    });
    return { url: "private:" + file.id };
  }
  async readReviewDocument(id: string) {
    const ref = "private:" + id;
    const application = await this.prisma.workerJoinApplication.findFirst({
      where: {
        status: { in: ["submitted", "reviewing"] },
        OR: [{ idCardFrontUrl: ref }, { idCardBackUrl: ref }]
      },
      select: { userId: true }
    });
    return application ? this.readOwnedDocument(application.userId, id) : null;
  }
  async readDocument(id: string) {
    return this.prisma.privateDocument.findUnique({
      where: { id },
      select: { mimeType: true, content: true }
    });
  }
  async readOwnedDocument(ownerId: string, id: string) {
    return this.prisma.privateDocument.findFirst({
      where: { id, ownerId },
      select: { mimeType: true, content: true }
    });
  }
  async isLegacyDocument(token: string, reviewOnly = false) {
    const suffix = "/api/files/cos/" + token;
    const where = {
      OR: [{ idCardFrontUrl: { endsWith: suffix } }, { idCardBackUrl: { endsWith: suffix } }]
    };
    if (reviewOnly)
      return Boolean(
        await this.prisma.workerJoinApplication.findFirst({
          where: { ...where, status: { in: ["submitted", "reviewing"] } },
          select: { id: true }
        })
      );
    return Boolean(
      (await this.prisma.workerJoinApplication.findFirst({ where, select: { id: true } })) ||
      (await this.prisma.workerAccount.findFirst({ where, select: { id: true } }))
    );
  }
  async savePublicImage(buffer: Buffer) {
    const mimeType = this.imageType(buffer);
    const id = createHash("sha256").update(buffer).digest("hex");
    await this.prisma.productImage.upsert({
      where: { id },
      create: { id, mimeType, content: new Uint8Array(buffer) },
      update: { mimeType },
      select: { id: true }
    });
    return { id, mimeType };
  }

  async readPublicImage(id: string) {
    if (!/^[a-f0-9]{64}$/.test(id)) return null;
    return this.prisma.productImage.findUnique({
      where: { id },
      select: { mimeType: true, content: true }
    });
  }
  async publicImageMeta(id: string) {
    if (!/^[a-f0-9]{64}$/.test(id)) return null;
    return this.prisma.productImage.findUnique({
      where: { id },
      select: { id: true, mimeType: true, createdAt: true }
    });
  }
}
