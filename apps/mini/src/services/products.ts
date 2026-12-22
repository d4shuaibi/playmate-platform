import { publicResource } from "./public-resource";
import { QueryParams } from "../utils/query-params";
import { request } from "./http";
import { apiPaths } from "./api-paths";

export type MiniProductCategory = {
  id: string;
  name: string;
};

export type MiniProductNotice = {
  id: string;
  level: "warn" | "error" | "info";
  text: string;
};

export type MiniProduct = {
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
  descriptionLines: string[];
  notices: MiniProductNotice[];
};

export type MiniProductCard = Omit<MiniProduct, "rules" | "badges" | "notices" | "titleAccent">;

const categories = publicResource(
  async () =>
    (
      await request<{ items: MiniProductCategory[] }>(apiPaths.miniProductCategories, {
        skipAuth: true
      })
    ).data.items
);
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
