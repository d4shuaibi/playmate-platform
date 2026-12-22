import { publicResource } from "./public-resource";
import { request } from "./http";
import { apiPaths } from "./api-paths";

export type MiniBanner = {
  id: string;
  title: string;
  subtitle: string;
  imageUrl: string;
  linkUrl: string | null;
  sortOrder: number;
};

export type MiniNotice = {
  id: string;
  imageUrl?: string;
  content: string;
  sortOrder: number;
};

function contentList<T>(path: string) {
  return publicResource(
    async () => (await request<{ items: T[] }>(path, { skipAuth: true })).data.items
  );
}
const banners = contentList<MiniBanner>(apiPaths.miniBanners);
const notices = contentList<MiniNotice>(apiPaths.miniNotices);
export const fetchMiniBanners = banners.get;
export const peekMiniBanners = banners.peek;
export const fetchMiniNotices = notices.get;
export const peekMiniNotices = notices.peek;
