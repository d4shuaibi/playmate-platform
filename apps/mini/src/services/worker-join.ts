import { useCloudUpload, uploadCloudFile } from "./cloud-upload";
import { gcm } from "@noble/ciphers/aes";
import { hexToBytes } from "@noble/ciphers/utils";
import Taro from "@tarojs/taro";
import { miniEnv } from "../config/env";
import { getToken } from "../utils/session";
import { apiPaths } from "./api-paths";
import { request } from "./http";

export type WorkerAssessmentType = "moba" | "fps" | "strategy" | "all-around";

export type WorkerAssessmentOption = {
  value: WorkerAssessmentType;
  label: string;
  description?: string;
  disabled?: boolean;
};
export type WorkerJoinStatus = "submitted" | "reviewing" | "approved" | "rejected";

export type WorkerJoinProgressData = {
  id: string;
  refNo: string;
  userId: string;
  workerNickname?: string;
  workerAvatar?: string;
  bio?: string;
  realName: string;
  age: number;
  phone: string;
  idNo: string;
  idCardFrontUrl?: string;
  idCardBackUrl?: string;
  assessmentType: WorkerAssessmentType;
  status: WorkerJoinStatus;
  rejectReason?: string;
  createdAt: string;
  updatedAt: string;
} | null;

/**
 * GET /api/mini/worker-join/assessment-options
 */
export const fetchWorkerAssessmentOptions = async (): Promise<WorkerAssessmentOption[]> => {
  const res = await request<{ items: WorkerAssessmentOption[] }>(
    apiPaths.miniWorkerJoinAssessmentOptions,
    { skipAuth: true }
  );
  return res.data.items ?? [];
};

export const fetchWorkerJoinProgress = async () => {
  const res = await request<WorkerJoinProgressData>(apiPaths.miniWorkerJoinProgress, {
    method: "GET"
  });
  return res.data;
};

export const fetchIdCardPreview = async (side: "front" | "back") => {
  const res = await request<{ mimeType: string; contentBase64: string }>(
    apiPaths.miniWorkerJoinIdCardPreview + "?side=" + side,
    { method: "GET" }
  );
  const mimeType = res.data?.mimeType === "image/png" ? "image/png" : "image/jpeg";
  const contentBase64 = res.data?.contentBase64 ?? "";
  if (!contentBase64) throw new Error("证件预览失败");
  // 缩略图只保留在本次表单内存，不把身份证写入可跨账号复用的固定文件。
  return "data:" + mimeType + ";base64," + contentBase64;
};

export const applyWorkerJoin = async (input: {
  workerNickname?: string;
  workerAvatar?: string;
  bio?: string;
  realName: string;
  age: number;
  phone: string;
  idNo: string;
  idCardFrontUrl: string;
  idCardBackUrl: string;
  assessmentType: string;
}) => {
  const res = await request<{ id: string; refNo: string; status: WorkerJoinStatus }>(
    apiPaths.miniWorkerJoinApply,
    {
      method: "POST",
      body: input
    }
  );
  return res.data;
};

// 只有密文进入云存储，后台导入私有证件库后即可删除。
type PhotoResult = {
  url: string;
  scan: {
    side: "front" | "back";
    manual?: boolean;
    realName?: string;
    age?: number;
    idNo?: string;
    authority?: string;
    validDate?: string;
  };
};
async function uploadPrivatePhoto(path: string, side: string) {
  const { data } = await request<{ cloudPath: string; secret: string }>(
    apiPaths.miniWorkerJoinIdCardUploadUrl,
    { method: "POST", body: { mode: "cloud" } }
  );
  if (!data?.cloudPath || !data.secret) throw new Error("请先更新证件上传服务");
  const fs = Taro.getFileSystemManager();
  const bytes = new Uint8Array(fs.readFileSync(path) as ArrayBuffer);
  if (bytes.length > 5 * 1024 * 1024) throw new Error("图片不能超过 5 MB");
  const secret = hexToBytes(data.secret);
  const encrypted = gcm(secret.subarray(0, 32), secret.subarray(32)).encrypt(bytes);
  const temp = Taro.env.USER_DATA_PATH + "/" + side + "-" + data.cloudPath.split("/").pop();
  let fileID = "";
  try {
    fs.writeFileSync(temp, encrypted.buffer as ArrayBuffer);
    fileID = await uploadCloudFile(temp, data.cloudPath);
    const result = await request<PhotoResult>(apiPaths.miniWorkerJoinIdCardUpload, {
      method: "POST",
      body: { side, consent: "yes", fileID, secret: data.secret }
    });
    return result.data;
  } finally {
    try {
      fs.unlinkSync(temp);
    } catch {
      /* 写入失败时文件可能不存在 */
    }
    if (fileID)
      void Taro.cloud
        .deleteFile({ fileList: [fileID], config: { env: __CLOUD_ENV_ID__ } })
        .catch(() => undefined);
  }
}
function uploadError(error: unknown): Error {
  const msg =
    error instanceof Error ? error.message : String((error as { errMsg?: string })?.errMsg ?? "");
  if (/domain|合法域名/i.test(msg)) return new Error("上传域名受限，请检查后台版本");
  if (/413|too large|exceed.*size/i.test(msg)) return new Error("图片过大，请裁剪后重试");
  if (/401|403|登录/.test(msg)) return new Error("登录已失效，请重新登录");
  if (/timeout|超时/i.test(msg)) return new Error("上传超时，请检查网络后重试");
  const code = msg.match(/HTTP (\d{3})/)?.[1];
  if (code) return new Error("证件上传接口异常（" + code + "）");
  return error instanceof Error ? error : new Error("上传连接失败，请检查网络后重试");
}

export const uploadIdCardPhoto = async (
  tempFilePath: string,
  side: "front" | "back",
  size?: number
): Promise<PhotoResult> => {
  try {
    if (size && size > 5 * 1024 * 1024) throw new Error("图片不能超过 5 MB");
    let ref: PhotoResult | undefined;
    if (useCloudUpload) ref = await uploadPrivatePhoto(tempFilePath, side);
    else {
      const token = getToken();
      if (!token) throw new Error("请先登录");
      const res = await Taro.uploadFile({
        url: miniEnv.apiBaseUrl + apiPaths.miniWorkerJoinIdCardUpload,
        filePath: tempFilePath,
        name: "file",
        formData: { side, consent: "yes" },
        header: { Authorization: "Bearer " + token }
      });
      const payload = JSON.parse(res.data) as {
        code: number;
        message: string;
        data?: PhotoResult;
      };
      if (payload.code !== 0) throw new Error(payload.message || "证件照上传失败");
      ref = payload.data;
    }
    if (ref?.scan?.side !== side || !ref?.url?.startsWith("private:"))
      throw new Error("未获取到私有证件凭证，请重试");
    return ref;
  } catch (error) {
    throw uploadError(error);
  }
};
