import { PrismaService } from "../../prisma/prisma.service";
import { BadRequestException, Injectable } from "@nestjs/common";
import { createHash, randomUUID } from "crypto";

export type StoredFile = {
  id: string;
  mimeType: string;
  originalName: string;
  buffer: Buffer;
  createdAt: number;
};

@Injectable()
export class FilesService {
  constructor(private readonly prisma: PrismaService) {}

  // 仅供公开商品素材使用，按内容去重，避免反复提交产生相同的图片。
  async saveProductImage(buffer: Buffer) {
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
    const id = createHash("sha256").update(buffer).digest("hex");
    await this.prisma.productImage.upsert({
      where: { id },
      create: { id, mimeType, content: new Uint8Array(buffer) },
      update: { mimeType },
      select: { id: true }
    });
    return { id, mimeType };
  }

  async readProductImage(id: string) {
    if (!/^[a-f0-9]{64}$/.test(id)) return null;
    return this.prisma.productImage.findUnique({
      where: { id },
      select: { mimeType: true, content: true }
    });
  }
  private readonly storage = new Map<string, StoredFile>();

  public saveFile(params: { buffer: Buffer; mimeType: string; originalName: string }) {
    const id = randomUUID();
    const record: StoredFile = {
      id,
      mimeType: params.mimeType,
      originalName: params.originalName,
      buffer: params.buffer,
      createdAt: Date.now()
    };
    this.storage.set(id, record);
    return record;
  }

  public getFile(id: string) {
    return this.storage.get(id) ?? null;
  }
}
