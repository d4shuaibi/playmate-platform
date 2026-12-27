import { useCloudUpload, uploadCloudFile } from "./cloud-upload";
import Taro from "@tarojs/taro";
import { miniEnv } from "../config/env";
import { getToken } from "../utils/session";
import { apiPaths } from "./api-paths";
import { request } from "./http";
import type { MiniOrderTabCounts } from "./orders";

/** GET /api/mini/me */
export type MiniMePayload = {
  nickname: string;
  avatarUrl: string | null;
  userId: string;
  displayId: string;
  hasWorkerAccount?: boolean;
  walletBalance: number;
  orderCounts: MiniOrderTabCounts;
  unreadOrderCounts?: MiniOrderTabCounts;
};

let meCache: MiniMePayload | null = null;
let meTask: Promise<MiniMePayload> | null = null;
let meToken = "";

/** 已登录用户的「我的」缓存，供个人中心首屏直接展示 */
export const peekMiniMe = () => {
  const token = getToken() ?? "";
  if (!token || token !== meToken) return null;
  return meCache;
};

/**
 * 拉取当前登录用户「我的」聚合数据（资料、余额、订单统计）。
 */
const loadMiniMe = async (fresh = false): Promise<MiniMePayload> => {
  const token = getToken() ?? "";
  if (!fresh && meTask && token === meToken) return meTask;

  if (token !== meToken) meCache = null;
  meToken = token;
  const task: Promise<MiniMePayload> = request<MiniMePayload>(apiPaths.miniMe)
    .then((envelope) => {
      if (meTask === task && meToken === token && getToken() === token) meCache = envelope.data;
      return envelope.data;
    })
    .finally(() => {
      if (meTask === task) meTask = null;
    });
  meTask = task;
  return task;
};

export const fetchMiniMe = async (fresh = false): Promise<MiniMePayload> => loadMiniMe(fresh);

/**
 * 更新「我的」资料（昵称 / 头像），返回更新后的聚合数据。
 */
export const updateMiniProfile = async (input: {
  nickname?: string;
  avatarUrl?: string;
}): Promise<MiniMePayload> => {
  const envelope = await request<MiniMePayload>(apiPaths.miniMe, {
    method: "PATCH",
    body: input
  });
  meCache = envelope.data;
  meToken = getToken() ?? "";
  return envelope.data;
};

type AvatarUploadTicket =
  | { mode: "direct" }
  | {
      mode: "cos";
      uploadUrl: string;
      formFields: Record<string, string>;
      fileId: string;
      accessUrl: string;
    };

const avatarExt = (tempFilePath: string): string => {
  const matched = tempFilePath.toLowerCase().match(/\.(png|jpe?g|gif|webp)(?:\?|$)/);
  if (!matched) return ".jpg";
  return matched[1] === "jpeg" ? ".jpg" : `.${matched[1]}`;
};

/** 云文件 ID 为 ASCII，转成现有 /api/files/cos/:token 所需的 base64url。 */
const toBase64Url = (value: string): string => {
  const bytes = new Uint8Array(value.length);
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code > 255) throw new Error("头像上传失败");
    bytes[i] = code;
  }
  return Taro.arrayBufferToBase64(bytes.buffer)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
};

const toCosAccessUrl = (fileId: string): string =>
  `${miniEnv.apiBaseUrl.replace(/\/$/, "")}/api/files/cos/${toBase64Url(fileId)}`;

/**
 * 把对象存储代理地址还原成 cloud:// 文件 ID。
 * 小程序 image 可直接使用 cloud://，正式版不必再走 downloadFile 域名和 302。
 */
export const avatarDisplaySrc = (avatarUrl: string): string => miniImageSrc(avatarUrl);

/** 正式版把对象存储代理地址还原成 cloud://，商品图、订单封面和头像共用。 */
export const miniImageSrc = (imageUrl: string): string => {
  if (process.env.TARO_ENV === "h5" && imageUrl.startsWith("cloud://"))
    return toCosAccessUrl(imageUrl);
  if (!useCloudUpload) return imageUrl;
  const marker = "/api/files/cos/";
  const index = imageUrl.indexOf(marker);
  if (index < 0) return imageUrl;
  const token = imageUrl.slice(index + marker.length).split(/[?#]/)[0];
  if (!token) return imageUrl;
  try {
    const padded =
      token.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (token.length % 4)) % 4);
    const bytes = new Uint8Array(Taro.base64ToArrayBuffer(padded));
    let fileId = "";
    for (let i = 0; i < bytes.length; i += 1) fileId += String.fromCharCode(bytes[i]);
    return fileId.startsWith("cloud://") ? fileId : imageUrl;
  } catch {
    return imageUrl;
  }
};

const readErrorMessage = (error: unknown, fallback: string): string => {
  if (error instanceof Error && error.message.trim()) return error.message;
  if (error && typeof error === "object" && "errMsg" in error) {
    const errMsg = (error as { errMsg?: unknown }).errMsg;
    if (typeof errMsg === "string" && errMsg.trim()) return errMsg;
  }
  return fallback;
};

/**
 * 生产环境走微信云托管对象存储 SDK 上传，避开正式版对 uploadFile 合法域名的校验。
 * 返回可长期展示的本站访问地址。
 */
const uploadAvatarViaCloud = async (tempFilePath: string): Promise<string> => {
  try {
    return toCosAccessUrl(
      await uploadCloudFile(
        tempFilePath,
        `avatars/${Date.now()}-${Math.random().toString(36).slice(2, 10)}${avatarExt(tempFilePath)}`
      )
    );
  } catch (error) {
    throw new Error(readErrorMessage(error, "头像上传失败"));
  }
};

/**
 * 上传头像临时文件，返回可长期展示的头像直链。
 * 生产环境走云存储；开发环境优先对象存储直传，不可用时回退本地 multipart。
 */
export const uploadAvatar = async (tempFilePath: string): Promise<string> => {
  if (process.env.TARO_ENV === "h5" && !getToken()) throw Error("请先登录");
  if (useCloudUpload) return uploadAvatarViaCloud(tempFilePath);

  const ticket: AvatarUploadTicket =
    process.env.TARO_ENV === "h5"
      ? { mode: "direct" }
      : (
          await request<AvatarUploadTicket>(apiPaths.miniMeAvatarUploadUrl, {
            method: "POST",
            body: { filename: "avatar.png" }
          })
        ).data;

  if (ticket.mode === "cos") {
    const res = await Taro.uploadFile({
      url: ticket.uploadUrl,
      filePath: tempFilePath,
      name: "file",
      formData: ticket.formFields
    });
    if (res.statusCode < 200 || res.statusCode >= 300) {
      throw new Error("头像上传失败");
    }
    return ticket.accessUrl;
  }

  // direct：本地联调回退，由服务端持久化保存
  const token = getToken();
  const res = await Taro.uploadFile({
    url: `${miniEnv.apiBaseUrl}${apiPaths.miniMeAvatarUpload}`,
    filePath: tempFilePath,
    name: "file",
    header: token ? { Authorization: `Bearer ${token}` } : {}
  });
  if (res.statusCode < 200 || res.statusCode >= 300) {
    throw new Error("头像上传失败");
  }
  const payload = JSON.parse(res.data) as {
    code: number;
    message: string;
    data?: { url?: string };
  };
  if (payload.code !== 0 || !payload.data?.url) {
    throw new Error(payload.message || "头像上传失败");
  }
  return payload.data.url;
};
