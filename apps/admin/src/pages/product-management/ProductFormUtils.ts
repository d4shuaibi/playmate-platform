import { requestUploadFile } from "../../services/customer-service/api";
import type { UploadFile } from "antd/es/upload/interface";
import type { ProductNotice, ProductNoticeLevel } from "../../services/product/types";

export const normalizeUploadFiles = (event: { fileList: UploadFile[] } | UploadFile[]) => {
  if (Array.isArray(event)) return event;
  return event?.fileList ?? [];
};

export const resolveUploadUrlFromFileList = (fileList?: UploadFile[]) => {
  const file = fileList?.[0];
  if (!file || file.status === "error") return undefined;
  // 仅认已上传的远端地址；thumbUrl 是 antd 生成的 base64 本地预览，
  // 当成 url 会把整张图内联进请求体撑爆 1MB 网关限制，必须走 COS 直传。
  if (typeof file.url === "string" && file.url.length > 0 && !file.url.startsWith("data:")) {
    return file.url;
  }
  return undefined;
};

export const getOriginFileFromList = (fileList?: UploadFile[]) => {
  const origin = fileList?.[0]?.originFileObj;
  if (origin instanceof File) return origin;
  return undefined;
};

export const buildDoneUploadFileFromUrl = (params: { uid: string; url: string; name?: string }) => {
  const item: UploadFile = {
    uid: params.uid,
    name: params.name ?? "image",
    status: "done",
    url: params.url
  };
  return item;
};

export const splitLines = (raw: string) => {
  return raw
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
};

export const joinLines = (lines: string[] | undefined) => {
  return (lines ?? []).join("\n");
};

export const parseNoticesText = (raw: string): ProductNotice[] => {
  const lines = splitLines(raw);
  const now = Date.now();
  return lines
    .map((line, index) => {
      const separatorIndex = line.indexOf(":");
      if (separatorIndex <= 0) return null;
      const levelRaw = line.slice(0, separatorIndex).trim();
      const text = line.slice(separatorIndex + 1).trim();
      const level: ProductNoticeLevel | null =
        levelRaw === "warn" || levelRaw === "error" || levelRaw === "info" ? levelRaw : null;
      if (!level || !text) return null;
      return {
        id: `notice-${now}-${index}`,
        level,
        text
      };
    })
    .filter((item): item is ProductNotice => Boolean(item));
};

export const formatNoticesText = (notices: ProductNotice[] | undefined) => {
  return (notices ?? []).map((item) => `${item.level}:${item.text}`).join("\n");
};

// 保存前实际解码图片，避免将失效链接或上传控件的临时预览写入商品。
async function resolveProductImage(token: string, file: UploadFile, label: string) {
  const original = getOriginFileFromList([file]);
  const url = original
    ? (await requestUploadFile(token, original, "product")).url
    : resolveUploadUrlFromFileList([file]);
  if (!url || !/^https?:\/\//i.test(url)) throw new Error(label + "缺少永久地址，请重新上传");
  const img = new Image();
  await new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(() => fail(), 15000);
    function fail() {
      window.clearTimeout(timer);
      reject(new Error(label + "无法读取，请重新上传或检查图片服务"));
    }
    img.onerror = fail;
    img.onload = () => {
      window.clearTimeout(timer);
      resolve();
    };
    img.src = url;
  });
  return url;
}

export async function prepareProductImages(
  token: string,
  cover: UploadFile[],
  gallery: UploadFile[]
) {
  if (!cover?.length || !gallery?.length) throw new Error("请上传商品封面和至少一张轮播图");
  const imageUrl = await resolveProductImage(token, cover[0], "封面");
  const heroImages = await Promise.all(
    gallery.map((file, i) => resolveProductImage(token, file, "轮播图第 " + (i + 1) + " 张"))
  );
  return { imageUrl, heroImages };
}
