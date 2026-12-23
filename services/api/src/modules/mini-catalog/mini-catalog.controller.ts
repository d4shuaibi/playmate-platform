import { Controller, Get, Param, Query, Res } from "@nestjs/common";
import type { Response } from "express";
import { ProductCategoryService } from "../product-category/product-category.service";
import { ProductService } from "../product/product.service";

@Controller("mini")
export class MiniCatalogController {
  constructor(
    private readonly productCategoryService: ProductCategoryService,
    private readonly productService: ProductService
  ) {}

  /**
   * GET /api/mini/product-categories
   * 小程序端商品分类（仅返回正常分类）
   */
  @Get("product-categories")
  async listCategories(@Query("page") page?: string) {
    const data = await this.productCategoryService.listCategories({
      disabled: false,
      page: Number(page) || 1,
      pageSize: 100
    });
    return data;
  }

  private readonly encoded = new WeakMap<object, Buffer>();
  private readonly cards = new WeakMap<object, Buffer>();

  /**
   * GET /api/mini/products?keyword=&categoryId=
   * 小程序端商品列表（仅返回已上架商品）
   */
  @Get("products")
  async listProducts(
    @Res() response: Response,
    @Query("page") page: string,
    @Query("keyword") keyword?: string,
    @Query("gamePlatform") gamePlatform?: string,
    @Query("gameName") gameName?: string,
    @Query("categoryId") categoryId?: string,
    @Query("view") view?: string
  ) {
    const result = await this.productService.listProducts(
      {
        name: keyword ?? "",
        gamePlatform,
        gameName,
        publicOnly: true,
        categoryId: categoryId ?? "",
        status: "enabled",
        page: Number(page) || 1,
        pageSize: 100
      },
      view === "card"
    );
    // 同一份查询结果只编码一次，结果释放时 WeakMap 条目也随之回收。
    const buffers = view === "card" ? this.cards : this.encoded;
    let bytes = buffers.get(result);
    if (!bytes) {
      const data = result.data;
      // 列表只消费首图与首行简介，详情、下单仍读取完整商品。
      const payload =
        view === "card" && data
          ? {
              ...result,
              data: {
                ...data,
                items: data.items.map((item) => ({
                  id: item.id,
                  name: item.name,
                  categoryId: item.categoryId,
                  categoryName: item.categoryName,
                  gameName: item.gameName,
                  gamePlatform: item.gamePlatform,
                  price: item.price,
                  originPrice: item.originPrice,
                  sales: item.sales,
                  soldOut: item.soldOut,
                  imageUrl: item.imageUrl,
                  heroImages: item.heroImages.slice(0, 1),
                  descriptionLines: item.descriptionLines.slice(0, 1),
                  stockText: item.stockText
                }))
              }
            }
          : result;
      bytes = Buffer.from(JSON.stringify(payload));
      buffers.set(result, bytes);
    }
    response.setHeader("Content-Type", "application/json; charset=utf-8");
    response.setHeader("Content-Length", bytes.length);
    response.end(bytes);
  }

  /**
   * GET /api/mini/products/:id
   * 小程序端商品详情（仅已上架可访问）
   */
  @Get("products/:id")
  async detail(@Param("id") id: string) {
    const result = await this.productService.getProduct(id);
    if (result.code !== 0 || !result.data) return result;
    if (result.data.categoryDisabled || result.data.status !== "enabled") {
      return { code: 404, message: "product not found", data: null };
    }
    return result;
  }
}
