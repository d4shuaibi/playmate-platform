import Taro from "@tarojs/taro";
import { avatarDisplaySrc } from "../services/mini-me";

const readErrMsg = (error: unknown): string => {
  if (error instanceof Error && error.message.trim()) return error.message;
  if (error && typeof error === "object" && "errMsg" in error) {
    const errMsg = (error as { errMsg?: unknown }).errMsg;
    if (typeof errMsg === "string" && errMsg.trim()) return errMsg;
  }
  return "";
};

/** 把展示地址落成本地临时文件，正式版优先走云文件下载，避开 downloadFile 合法域名和 302。 */
export const resolveLocalImagePath = async (rawUrl: string): Promise<string> => {
  const src = avatarDisplaySrc(rawUrl);

  if (src.startsWith("cloud://")) {
    const downloaded = await Taro.cloud.downloadFile({ fileID: src });
    if (downloaded.tempFilePath) return downloaded.tempFilePath;
  }

  try {
    const info = await Taro.getImageInfo({ src });
    if (info.path) return info.path;
  } catch {
    /* 继续尝试普通下载 */
  }

  const downloadUrl = src.startsWith("cloud://") ? rawUrl : src;
  const download = await Taro.downloadFile({ url: downloadUrl });
  if (download.statusCode && download.statusCode !== 200) {
    throw new Error("二维码下载失败");
  }
  if (!download.tempFilePath) {
    throw new Error("二维码下载失败");
  }
  return download.tempFilePath;
};

const ensureAlbumPermission = async () => {
  try {
    const setting = await Taro.getSetting();
    if (setting.authSetting["scope.writePhotosAlbum"]) return;
    await Taro.authorize({ scope: "scope.writePhotosAlbum" });
  } catch {
    /* 交给保存接口的失败回调处理授权 */
  }
};

/** 保存网络/云存储图片到系统相册。 */
export const saveImageToAlbum = async (rawUrl: string) => {
  await ensureAlbumPermission();
  const filePath = await resolveLocalImagePath(rawUrl);
  await Taro.saveImageToPhotosAlbum({ filePath });
};

export const isAlbumPermissionError = (error: unknown) => {
  const errMsg = readErrMsg(error).toLowerCase();
  return (
    errMsg.includes("auth deny") ||
    errMsg.includes("authorize") ||
    errMsg.includes("permission") ||
    errMsg.includes("privacy")
  );
};

export const albumSaveErrorMessage = (error: unknown, fallback: string) =>
  readErrMsg(error) || fallback;
