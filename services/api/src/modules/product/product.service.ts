import { BadRequestException } from "@nestjs/common";
import { isTemporaryImage } from "../files/image-url";
import { Injectable } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import { CatalogProductStatus } from "@prisma/client";
import { decimalLikeToNumber } from "../../lib/decimal-like";
import { PrismaService } from "../../prisma/prisma.service";
import { Product, type ProductNotice, ProductStatus } from "./product.types";

type ApiEnvelope<T> =
  | { code: 0; message: string; data: T }
  | { code: number; message: string; data: null };

type ListFilters = {
  gamePlatform?: string;
  gameName?: string;
  publicOnly?: boolean;
  name?: string;
  categoryId?: string;
  status?: ProductStatus;
  page?: number;
  pageSize?: number;
};

type CreateProductRequest = {
  name: string;
  imageUrl: string;
  heroImages: string[];
  titleAccent?: string;
  categoryId: string;
  categoryName: string;
  price: number;
  originPrice?: number | null;
  soldOut?: boolean;
  stockText?: string;
  badges?: string[];
  serviceSpecs?: Record<string, string>;
  descriptionLines?: string[];
  notices?: ProductNotice[];
  createdBy: string;
};

type UpdateProductRequest = {
  name: string;
  imageUrl: string;
  heroImages: string[];
  titleAccent?: string;
  categoryId: string;
  categoryName: string;
  price: number;
  originPrice?: number | null;
  soldOut?: boolean;
  stockText?: string;
  badges?: string[];
  serviceSpecs?: Record<string, string>;
  descriptionLines?: string[];
  notices?: ProductNotice[];
};

const normalizeKeyword = (value: string | undefined): string => {
  return (value ?? "").trim().toLowerCase();
};

const createProductId = (): string => {
  return `P-${Math.floor(10000 + Math.random() * 90000)}`;
};

const normalizePrice = (value: unknown): number | null => {
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) return null;
  if (num <= 0) return null;
  return Math.round(num * 100) / 100;
};

const normalizeOptionalPrice = (value: unknown): number | null => {
  if (value === null || value === undefined || value === "") return null;
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) return null;
  if (num <= 0) return null;
  return Math.round(num * 100) / 100;
};

const normalizeStringArray = (value: unknown): string[] => {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => (typeof item === "string" ? item.trim() : ""))
    .filter((item) => item.length > 0);
};

const normalizeNotices = (value: unknown): ProductNotice[] => {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => {
      if (!item || typeof item !== "object") return null;
      const raw = item as { id?: unknown; level?: unknown; text?: unknown };
      const id = typeof raw.id === "string" && raw.id.trim() ? raw.id.trim() : "";
      const level =
        raw.level === "warn" || raw.level === "error" || raw.level === "info" ? raw.level : null;
      const text = typeof raw.text === "string" ? raw.text.trim() : "";
      if (!id || !level || !text) return null;
      return { id, level, text } as ProductNotice;
    })
    .filter((item): item is ProductNotice => Boolean(item));
};

const parseNoticesJson = (raw: Prisma.JsonValue): ProductNotice[] => {
  return normalizeNotices(raw);
};

const statusToApi = (s: CatalogProductStatus): ProductStatus =>
  s === CatalogProductStatus.enabled ? "enabled" : "disabled";

const statusToDb = (s: ProductStatus): CatalogProductStatus =>
  s === "enabled" ? CatalogProductStatus.enabled : CatalogProductStatus.disabled;

export const mapRowToProduct = (row: {
  category: { name: string; gameName: string; gamePlatform: "pc" | "mobile"; disabled: boolean };
  id: string;
  name: string;
  imageUrl: string;
  heroImages: Prisma.JsonValue;
  titleAccent: string;
  categoryId: string;
  categoryName: string;
  price: unknown;
  originPrice: unknown | null;
  soldOut: boolean;
  stockText: string;
  badges: Prisma.JsonValue;
  serviceSpecs: Prisma.JsonValue;
  descriptionLines: Prisma.JsonValue;
  notices: Prisma.JsonValue;
  status: CatalogProductStatus;
  createdAt: Date;
  createdBy: string;
}): Product => ({
  id: row.id,
  name: row.name,
  imageUrl: row.imageUrl,
  heroImages: row.heroImages as string[],
  titleAccent: row.titleAccent,
  categoryId: row.categoryId,
  categoryName: row.category.name,
  gameName: row.category.gameName,
  gamePlatform: row.category.gamePlatform,
  categoryDisabled: row.category.disabled,
  price: decimalLikeToNumber(row.price),
  originPrice: row.originPrice === null ? null : decimalLikeToNumber(row.originPrice),
  sales: 0,
  soldOut: row.soldOut,
  serviceSpecs: (row.serviceSpecs ?? {}) as Record<string, string>,
  rules: [
    [
      row.category.gamePlatform === "pc" ? "端游" : "手游",
      row.category.gameName,
      row.category.name
    ].join(" · "),
    "支付后指派自选打手或由客服派单，打手确认后开始服务。",
    "保底目标、服务时长及物资归属请以本商品说明为准，未注明时请先向客服确认。",
    "如遇炸单、未达目标或需换人，请保留对局记录并联系客服核实，确认结果后再结单。",
    "退款可在订单详情申请。请勿提供密码、验证码或私下转账。",
    ...Object.entries(row.serviceSpecs ?? {}).map(([key, value]) => key + "：" + value),
    ...(row.descriptionLines as string[]),
    ...parseNoticesJson(row.notices).map((n) => n.text)
  ].join("\n"),
  stockText: row.stockText,
  badges: row.badges as string[],
  descriptionLines: row.descriptionLines as string[],
  notices: parseNoticesJson(row.notices),
  status: statusToApi(row.status),
  createdAt: row.createdAt.toISOString().slice(0, 10),
  createdBy: row.createdBy
});

@Injectable()
export class ProductService {
  constructor(private readonly prisma: PrismaService) {}

  // 仅公开卡片列表使用短缓存，详情和下单校验仍直接查询数据库。
  private readonly cardPages = new Map<
    string,
    { until: number; value: ApiEnvelope<{ items: Product[]; total: number }> }
  >();
  private invalidateLists() {
    this.listing.clear();
    this.reading.clear();
    this.cardPages.clear();
  }

  private readonly listing = new Map<
    string,
    Promise<ApiEnvelope<{ items: Product[]; total: number }>>
  >();
  public listProducts(filters: ListFilters, cards = false) {
    const key = JSON.stringify([
      filters.name,
      filters.categoryId,
      filters.gamePlatform,
      filters.gameName,
      filters.publicOnly,
      filters.status,
      filters.page,
      filters.pageSize
    ]);
    const cacheable = cards && filters.status === "enabled" && !filters.name;
    const cached = cacheable && this.cardPages.get(key);
    if (cached && cached.until > Date.now()) return Promise.resolve(cached.value);
    const current = this.listing.get(key);
    if (current) return current;
    const task = this.readProducts(filters)
      .then((value) => {
        // 商品写入使旧查询失效，防止晚到的结果重新覆盖新价格。
        if (cacheable && value.code === 0 && this.listing.get(key) === task) {
          if (this.cardPages.size >= 32) this.cardPages.clear();
          this.cardPages.set(key, { value, until: Date.now() + 200 });
        }
        return value;
      })
      .finally(() => {
        if (this.listing.get(key) === task) this.listing.delete(key);
      });
    this.listing.set(key, task);
    return task;
  }

  private async readProducts(
    filters: ListFilters
  ): Promise<ApiEnvelope<{ items: Product[]; total: number }>> {
    const keyword = normalizeKeyword(filters.name);
    const categoryId = (filters.categoryId ?? "").trim();
    const pageSize = Math.max(1, Math.min(100, Math.floor(filters.pageSize ?? 10)));
    const page = Math.max(1, Math.floor(filters.page ?? 1));

    if (filters.gamePlatform && filters.gamePlatform !== "pc" && filters.gamePlatform !== "mobile")
      return { code: 400, message: "无效平台", data: null };
    const where: Prisma.ProductWhereInput = {
      category: {
        ...(filters.publicOnly ? { disabled: false } : {}),
        ...(filters.gameName ? { gameName: filters.gameName } : {}),
        gamePlatform:
          filters.gamePlatform === "mobile" || filters.gamePlatform === "pc"
            ? filters.gamePlatform
            : undefined
      },
      ...(filters.status ? { status: statusToDb(filters.status) } : {}),
      ...(categoryId ? { categoryId } : {}),
      ...(keyword.length > 0
        ? {
            OR: [
              { category: { gameName: { contains: keyword } } },
              { category: { name: { contains: keyword } } },
              { name: { contains: keyword } },
              { id: { contains: keyword } }
            ]
          }
        : {})
    };

    const [total, rows] = await this.prisma.$transaction([
      this.prisma.product.count({ where }),
      this.prisma.product.findMany({
        include: { category: true },
        where,
        orderBy: [{ createdAt: "desc" }, { id: "asc" }],
        skip: (page - 1) * pageSize,
        take: pageSize
      })
    ]);

    const counts = await this.prisma.bizOrder.groupBy({
      by: ["productId"],
      where: {
        productId: { in: rows.map((r) => r.id) },
        status: "done",
        refundStatus: { not: "approved" }
      },
      _count: { _all: true }
    });
    const sales = new Map(counts.map((r) => [r.productId, r._count._all]));
    return {
      code: 0,
      message: "ok",
      data: {
        items: rows.map((row) => ({ ...mapRowToProduct(row), sales: sales.get(row.id) ?? 0 })),
        total
      }
    };
  }

  public async createProduct(body: CreateProductRequest): Promise<ApiEnvelope<Product>> {
    const name = body.name.trim();
    const imageUrl = body.imageUrl.trim();
    const heroImages = normalizeStringArray(body.heroImages);
    const titleAccent = (body.titleAccent ?? "").trim();
    const categoryId = body.categoryId.trim();

    const createdBy = body.createdBy.trim();
    const price = normalizePrice(body.price);
    const originPrice = normalizeOptionalPrice(body.originPrice);
    const stockText = (body.stockText ?? "").trim();
    const badges = normalizeStringArray(body.badges);
    const descriptionLines = normalizeStringArray(body.descriptionLines);
    const notices = normalizeNotices(body.notices);

    if (!name) return { code: 400, message: "name is required", data: null };
    if (!imageUrl) return { code: 400, message: "imageUrl is required", data: null };
    if ([imageUrl, ...heroImages].some(isTemporaryImage))
      return {
        code: 400,
        message: "商品图片为临时地址，请刷新后台并重新上传封面和轮播图",
        data: null
      };
    if (heroImages.length === 0)
      return { code: 400, message: "heroImages is required", data: null };
    if (!categoryId) return { code: 400, message: "categoryId is required", data: null };

    if (!createdBy) return { code: 400, message: "createdBy is required", data: null };
    if (!price) return { code: 400, message: "price is invalid", data: null };

    const cat = await this.prisma.productCategory.findUnique({ where: { id: categoryId } });
    if (!cat || cat.disabled) {
      return { code: 400, message: "category not found or disabled", data: null };
    }

    let id = "";
    for (let i = 0; i < 8; i += 1) {
      const candidate = createProductId();
      const hit = await this.prisma.product.findUnique({ where: { id: candidate } });
      if (!hit) {
        id = candidate;
        break;
      }
    }
    if (!id) id = createProductId();

    const noticesJson = notices as unknown as Prisma.InputJsonValue;

    const row = await this.prisma.product.create({
      include: { category: true },
      data: {
        id,
        name,
        imageUrl,
        heroImages,
        titleAccent,
        categoryId,
        categoryName: cat.name,
        price,
        originPrice,

        soldOut: body.soldOut === true,
        stockText,
        badges,
        serviceSpecs: normalizeSpecs(body.serviceSpecs),
        descriptionLines,
        notices: noticesJson,
        status: CatalogProductStatus.enabled,
        createdBy
      }
    });
    this.invalidateLists();

    return { code: 0, message: "ok", data: mapRowToProduct(row) };
  }

  // 同一商品只合并正在进行的查询，完成即释放，不缓存已返回的下单价格。
  private readonly reading = new Map<string, Promise<ApiEnvelope<Product>>>();
  public getProduct(id: string): Promise<ApiEnvelope<Product>> {
    const current = this.reading.get(id);
    if (current) return current;
    const task = this.readProduct(id).finally(() => {
      if (this.reading.get(id) === task) this.reading.delete(id);
    });
    this.reading.set(id, task);
    return task;
  }
  private async readProduct(id: string): Promise<ApiEnvelope<Product>> {
    const row = await this.prisma.product.findUnique({
      where: { id },
      include: { category: true }
    });
    if (!row) return { code: 404, message: "product not found", data: null };
    return { code: 0, message: "ok", data: mapRowToProduct(row) };
  }

  public async updateProduct(
    id: string,
    body: UpdateProductRequest
  ): Promise<ApiEnvelope<Product>> {
    const name = body.name.trim();
    const imageUrl = body.imageUrl.trim();
    const heroImages = normalizeStringArray(body.heroImages);
    const titleAccent = (body.titleAccent ?? "").trim();
    const categoryId = body.categoryId.trim();

    const price = normalizePrice(body.price);
    const originPrice = normalizeOptionalPrice(body.originPrice);
    const stockText = (body.stockText ?? "").trim();
    const badges = normalizeStringArray(body.badges);
    const descriptionLines = normalizeStringArray(body.descriptionLines);
    const notices = normalizeNotices(body.notices);

    if (!name) return { code: 400, message: "name is required", data: null };
    if (!imageUrl) return { code: 400, message: "imageUrl is required", data: null };
    if ([imageUrl, ...heroImages].some(isTemporaryImage))
      return {
        code: 400,
        message: "商品图片为临时地址，请刷新后台并重新上传封面和轮播图",
        data: null
      };
    if (heroImages.length === 0)
      return { code: 400, message: "heroImages is required", data: null };
    if (!categoryId) return { code: 400, message: "categoryId is required", data: null };

    if (!price) return { code: 400, message: "price is invalid", data: null };

    const cat = await this.prisma.productCategory.findUnique({ where: { id: categoryId } });
    if (!cat || cat.disabled) {
      return { code: 400, message: "category not found or disabled", data: null };
    }

    try {
      const row = await this.prisma.product.update({
        include: { category: true },
        where: { id },
        data: {
          name,
          imageUrl,
          heroImages,
          titleAccent,
          categoryId,
          categoryName: cat.name,
          price,
          originPrice,

          soldOut: body.soldOut === true,
          stockText,
          badges,
          serviceSpecs: normalizeSpecs(body.serviceSpecs),
          descriptionLines,
          notices: notices as unknown as Prisma.InputJsonValue
        }
      });
      this.invalidateLists();
      return { code: 0, message: "ok", data: mapRowToProduct(row) };
    } catch {
      return { code: 404, message: "product not found", data: null };
    }
  }

  public async deleteProduct(id: string): Promise<ApiEnvelope<{ success: true }>> {
    const result = await this.prisma.$transaction(
      async (tx): Promise<ApiEnvelope<{ success: true }>> => {
        // 先锁定父记录，避免检查后又有新订单关联。
        const rows = await tx.$queryRaw<
          { id: string }[]
        >`SELECT id FROM Product WHERE id=${id} FOR UPDATE`;
        if (!rows.length) return { code: 404, message: "商品不存在或已删除", data: null };
        if (await tx.bizOrder.findFirst({ where: { productId: id }, select: { id: true } })) {
          return {
            code: 409,
            message: "该商品已有关联订单，无法删除。如需下架，请使用禁用",
            data: null
          };
        }
        await tx.clubFavorite.deleteMany({ where: { kind: "product", target: id } });
        await tx.product.delete({ where: { id } });
        return { code: 0, message: "ok", data: { success: true } };
      }
    );
    if (result.code === 0) this.invalidateLists();
    return result;
  }

  public async disableProduct(id: string): Promise<ApiEnvelope<{ success: true }>> {
    try {
      await this.prisma.product.update({
        where: { id },
        data: { status: CatalogProductStatus.disabled }
      });
      this.invalidateLists();
      return { code: 0, message: "ok", data: { success: true } };
    } catch {
      return { code: 404, message: "product not found", data: null };
    }
  }

  public async enableProduct(id: string): Promise<ApiEnvelope<{ success: true }>> {
    try {
      await this.prisma.product.update({
        where: { id },
        data: { status: CatalogProductStatus.enabled }
      });
      this.invalidateLists();
      return { code: 0, message: "ok", data: { success: true } };
    } catch {
      return { code: 404, message: "product not found", data: null };
    }
  }
}

function normalizeSpecs(input?: Record<string, string>) {
  if (input === undefined) return undefined;
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw new BadRequestException("服务规格格式错误");
  const specs: Record<string, string> = {};
  for (const key of [
    "服务地图",
    "服务人数",
    "预计时长",
    "计时分钟",
    "掉线处理",
    "暂停规则",
    "超时处理",
    "装备损失",
    "老板失误处理",
    "保底目标",
    "物资归属",
    "保底未达处理",
    "炸单处理",
    "换人规则",
    "退款说明"
  ]) {
    const value = input[key] ?? "";
    if (typeof value !== "string" || value.length > 300)
      throw new BadRequestException(key + "限300字");
    if (
      key === "计时分钟" &&
      value.trim() &&
      (!/^[1-9]\d{0,3}$/.test(value.trim()) || Number(value) > 1440)
    )
      throw new BadRequestException("计时分钟应为1到1440的整数，任务单请留空");
    if (value.trim()) specs[key] = value.trim();
  }
  return specs;
}
