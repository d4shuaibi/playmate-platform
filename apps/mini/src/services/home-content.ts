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

export const fetchMiniBanners = async () => {
  const res = await request<{ items: MiniBanner[]; total: number }>(apiPaths.miniBanners, {
    skipAuth: true
  });
  return res.data.items;
};

let noticesCache: MiniNotice[] | null = null;
let noticesTask: Promise<MiniNotice[]> | null = null;

/** 首页已拉过的公告，供公告页首屏直接展示 */
export const peekMiniNotices = () => noticesCache;

export const fetchMiniNotices = async () => {
  if (noticesTask) return noticesTask;

  noticesTask = (async () => {
    const res = await request<{ items: MiniNotice[]; total: number }>(apiPaths.miniNotices, {
      skipAuth: true
    });
    noticesCache = res.data.items;
    return noticesCache;
  })().finally(() => {
    noticesTask = null;
  });

  return noticesTask;
};
