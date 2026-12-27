import { Injectable } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import { PrismaService } from "../../prisma/prisma.service";
import { ProductCategory } from "./product-category.types";

type ApiEnvelope<T> =
  | { code: 0; message: string; data: T }
  | { code: number; message: string; data: null };

type ListFilters = {
  keyword?: string;
  disabled?: boolean;
  page?: number;
  pageSize?: number;
};

type CreateCategoryRequest = UpdateCategoryRequest & {
  name: string;
  createdBy: string;
};

type UpdateCategoryRequest = { gamePlatform?: string; gameName?: string; name: string };

const normalizeKeyword = (value: string | undefined): string => {
  return (value ?? "").trim().toLowerCase();
};

const createCategoryId = (): string => {
  return `PC-${Math.floor(1000 + Math.random() * 9000)}`;
};

const mapRowToCategory = (row: {
  gamePlatform: "pc" | "mobile";
  gameName: string;
  id: string;
  name: string;
  disabled: boolean;
  createdAt: Date;
  createdBy: string;
}): ProductCategory => ({
  id: row.id,
  gamePlatform: row.gamePlatform,
  gameName: row.gameName,
  name: row.name,
  disabled: row.disabled,
  createdAt: row.createdAt.toISOString().slice(0, 10),
  createdBy: row.createdBy
});

@Injectable()
export class ProductCategoryService {
  constructor(private readonly prisma: PrismaService) {}

  public async listCategories(
    filters: ListFilters
  ): Promise<ApiEnvelope<{ items: ProductCategory[]; total: number }>> {
    const keywordRaw = normalizeKeyword(filters.keyword);
    const pageSize = Math.max(1, Math.min(100, Math.floor(filters.pageSize ?? 10)));
    const page = Math.max(1, Math.floor(filters.page ?? 1));

    const where: Prisma.ProductCategoryWhereInput = {
      ...(filters.disabled !== undefined ? { disabled: filters.disabled } : {}),
      ...(keywordRaw.length > 0
        ? {
            OR: [
              { gameName: { contains: keywordRaw } },
              { name: { contains: keywordRaw } },
              { id: { contains: keywordRaw } }
            ]
          }
        : {})
    };

    const [total, rows] = await this.prisma.$transaction([
      this.prisma.productCategory.count({ where }),
      this.prisma.productCategory.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "asc" }],
        skip: (page - 1) * pageSize,
        take: pageSize
      })
    ]);

    return {
      code: 0,
      message: "ok",
      data: {
        items: rows.map(mapRowToCategory),
        total
      }
    };
  }

  public async createCategory(body: CreateCategoryRequest) {
    return this.saveCategory(body, undefined, body.createdBy);
  }
  public async updateCategory(id: string, body: UpdateCategoryRequest) {
    return this.saveCategory(body, id);
  }

  // 同名业务分类可跨平台和游戏复用。串行化检查避免并发新增重复路径。
  private async saveCategory(
    body: UpdateCategoryRequest,
    id?: string,
    createdBy?: string
  ): Promise<ApiEnvelope<ProductCategory>> {
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const gameName = typeof body.gameName === "string" ? body.gameName.trim() : "";
    const gamePlatform = body.gamePlatform;
    if (
      !name ||
      name.length > 60 ||
      !gameName ||
      gameName.length > 60 ||
      (gamePlatform !== "pc" && gamePlatform !== "mobile")
    )
      return { code: 400, message: "请选择平台，游戏和业务分类名称须为 1～60 字", data: null };
    const path = { name, gameName, gamePlatform } as const;
    try {
      return await this.prisma.$transaction(
        async (db) => {
          const duplicate = await db.productCategory.findFirst({
            where: { ...path, ...(id ? { id: { not: id } } : {}) }
          });
          if (duplicate) return { code: 409, message: "该平台和游戏下已存在同名分类", data: null };
          const row = id
            ? await db.productCategory.update({ where: { id }, data: path })
            : await db.productCategory.create({
                data: { ...path, id: createCategoryId(), createdBy: createdBy || "admin" }
              });
          if (id)
            await db.product.updateMany({
              where: { categoryId: id },
              data: { categoryName: name }
            });
          return { code: 0 as const, message: "ok", data: mapRowToCategory(row) };
        },
        { isolationLevel: "Serializable" }
      );
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code === "P2025") return { code: 404, message: "分类不存在", data: null };
      if (code === "P2034" || code === "P2002")
        return { code: 409, message: "分类刚刚发生变化，请刷新后重试", data: null };
      throw e;
    }
  }
  public async getCategory(id: string): Promise<ApiEnvelope<ProductCategory>> {
    const row = await this.prisma.productCategory.findUnique({ where: { id } });
    if (!row) return { code: 404, message: "category not found", data: null };
    return { code: 0, message: "ok", data: mapRowToCategory(row) };
  }

  public async disableCategory(id: string): Promise<ApiEnvelope<{ success: true }>> {
    try {
      await this.prisma.productCategory.update({ where: { id }, data: { disabled: true } });
      return { code: 0, message: "ok", data: { success: true } };
    } catch {
      return { code: 404, message: "category not found", data: null };
    }
  }

  public async enableCategory(id: string): Promise<ApiEnvelope<{ success: true }>> {
    try {
      await this.prisma.productCategory.update({ where: { id }, data: { disabled: false } });
      return { code: 0, message: "ok", data: { success: true } };
    } catch {
      return { code: 404, message: "category not found", data: null };
    }
  }
  public async deleteProductCategory(id: string): Promise<ApiEnvelope<{ success: true }>> {
    const result = await this.prisma.$transaction(
      async (tx): Promise<ApiEnvelope<{ success: true }>> => {
        // 先锁定父记录，避免检查后又有新商品关联。
        const rows = await tx.$queryRaw<
          { id: string }[]
        >`SELECT id FROM ProductCategory WHERE id=${id} FOR UPDATE`;
        if (!rows.length) return { code: 404, message: "商品大类不存在或已删除", data: null };
        if (await tx.product.findFirst({ where: { categoryId: id }, select: { id: true } })) {
          return { code: 409, message: "该大类下仍有商品，请先移至其他大类或删除商品", data: null };
        }

        await tx.productCategory.delete({ where: { id } });
        return { code: 0, message: "ok", data: { success: true } };
      }
    );

    return result;
  }
}
