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

export const fetchMiniProductCategories = async () => {
  const res = await request<{ items: MiniProductCategory[]; total: number }>(
    apiPaths.miniProductCategories,
    { skipAuth: true }
  );
  return res.data.items;
};

export const fetchMiniProducts = async (params?: { keyword?: string; categoryId?: string }) => {
  const search = new QueryParams();
  if (params?.keyword?.trim()) search.set("keyword", params.keyword.trim());
  if (params?.categoryId?.trim()) search.set("categoryId", params.categoryId.trim());
  const items: MiniProduct[] = [];
  for (let page = 1; ; page++) {
    search.set("page", String(page));
    const { data } = await request<{ items: MiniProduct[]; total: number }>(
      apiPaths.miniProducts + "?" + search.toString(),
      { skipAuth: true }
    );
    items.push(...data.items);
    if (!data.items.length || items.length >= data.total) return items;
  }
};

export const fetchMiniProductDetail = async (id: string) => {
  const res = await request<MiniProduct>(`${apiPaths.miniProducts}/${encodeURIComponent(id)}`, {
    skipAuth: true
  });
  return res.data;
};
