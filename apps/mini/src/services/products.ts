import { publicResource } from "./public-resource";
import { QueryParams } from "../utils/query-params";
import { request } from "./http";
import { apiPaths } from "./api-paths";

export type MiniProductCategory = {
  gamePlatform: "pc" | "mobile";
  gameName: string;
  id: string;
  name: string;
};

export type MiniProductNotice = {
  id: string;
  level: "warn" | "error" | "info";
  text: string;
};

export type MiniProduct = {
  gamePlatform: "pc" | "mobile";
  gameName: string;
  id: string;
  name: string;
  imageUrl: string;
  heroImages: string[];
  titleAccent: string;
  categoryId: string;
  categoryName: string;
  price: number;
  originPrice: number | null;
  soldOut: boolean;
  sales: number;
  rules: string;
  stockText: string;
  badges: string[];
  serviceSpecs?: Record<string, string>;
  descriptionLines: string[];
  notices: MiniProductNotice[];
};

export type MiniProductCard = Omit<MiniProduct, "rules" | "badges" | "notices" | "titleAccent">;

/** 列表、搜索和订单封面只用商品封面。 */
export const productCoverUrl = (item: { imageUrl?: string | null }) => item.imageUrl?.trim() || "";

/** 商品详情只用详情页轮播图；没有轮播时再回退封面，避免详情空白。 */
export const productHeroImages = (item: {
  imageUrl?: string | null;
  heroImages?: string[] | null;
}) => {
  const heroes = (item.heroImages ?? []).map((url) => url.trim()).filter(Boolean);
  if (heroes.length > 0) return heroes;
  const cover = productCoverUrl(item);
  return cover ? [cover] : [];
};

const categories = publicResource(async () => {
  const items: MiniProductCategory[] = [];
  for (let page = 1; ; page++) {
    const { data } = await request<{ items: MiniProductCategory[]; total: number }>(
      apiPaths.miniProductCategories + "?page=" + page,
      { skipAuth: true }
    );
    items.push(...data.items);
    if (!data.items.length || items.length >= data.total) return items;
  }
});
export const peekMiniProductCategories = categories.peek;
export const fetchMiniProductCategories = categories.get;

async function loadCards(params?: { keyword?: string; categoryId?: string }) {
  const search = new QueryParams();
  search.set("view", "card");
  if (params?.keyword?.trim()) search.set("keyword", params.keyword.trim());
  if (params?.categoryId?.trim()) search.set("categoryId", params.categoryId.trim());
  const items: MiniProductCard[] = [];
  for (let page = 1; ; page++) {
    search.set("page", String(page));
    const { data } = await request<{ items: MiniProductCard[]; total: number }>(
      apiPaths.miniProducts + "?" + search.toString(),
      { skipAuth: true }
    );
    items.push(...data.items);
    if (!data.items.length || items.length >= data.total) {
      return items;
    }
  }
}
// 完整目录加载完才发布，分类筛选不会漏掉后续分页中的商品。
const catalog = publicResource(() => loadCards());
export const peekMiniProducts = catalog.peek;
export const fetchMiniProducts = (params?: { keyword?: string; categoryId?: string }) =>
  params?.keyword?.trim() || params?.categoryId?.trim() ? loadCards(params) : catalog.get();

export const fetchMiniProductDetail = async (id: string) => {
  const res = await request<MiniProduct>(`${apiPaths.miniProducts}/${encodeURIComponent(id)}`, {
    skipAuth: true
  });
  return res.data;
};
