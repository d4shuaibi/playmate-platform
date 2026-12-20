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

type MiniProductCard = Omit<MiniProduct, "rules" | "badges" | "notices" | "titleAccent">;

let categoriesCache: MiniProductCategory[] | null = null;
let categoriesTask: Promise<MiniProductCategory[]> | null = null;
const productsCache = new Map<string, MiniProductCard[]>();
const productsTasks = new Map<string, Promise<MiniProductCard[]>>();

const productCacheKey = (params?: { keyword?: string; categoryId?: string }) =>
  `${params?.keyword?.trim() ?? ""}|${params?.categoryId?.trim() ?? ""}`;

/** 首页已拉过的分类，供分类页首屏直接展示 */
export const peekMiniProductCategories = () => categoriesCache;

/** 首页已拉过的商品列表，供分类页首屏直接展示 */
export const peekMiniProducts = (params?: { keyword?: string; categoryId?: string }) =>
  productsCache.get(productCacheKey(params)) ?? null;

const loadMiniProductCategories = () => {
  if (categoriesTask) return categoriesTask;
  categoriesTask = (async () => {
    const res = await request<{ items: MiniProductCategory[]; total: number }>(
      apiPaths.miniProductCategories,
      { skipAuth: true }
    );
    categoriesCache = res.data.items;
    return categoriesCache;
  })().finally(() => {
    categoriesTask = null;
  });
  return categoriesTask;
};

export const fetchMiniProductCategories = async () => loadMiniProductCategories();

const loadMiniProducts = (params?: { keyword?: string; categoryId?: string }) => {
  const key = productCacheKey(params);
  const pending = productsTasks.get(key);
  if (pending) return pending;

  const task = (async () => {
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
        productsCache.set(key, items);
        return items;
      }
    }
  })().finally(() => {
    productsTasks.delete(key);
  });

  productsTasks.set(key, task);
  return task;
};

export const fetchMiniProducts = async (params?: { keyword?: string; categoryId?: string }) =>
  loadMiniProducts(params);

export const fetchMiniProductDetail = async (id: string) => {
  const res = await request<MiniProduct>(`${apiPaths.miniProducts}/${encodeURIComponent(id)}`, {
    skipAuth: true
  });
  return res.data;
};
