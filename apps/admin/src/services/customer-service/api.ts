import { verifyPublicImage } from "../public-image";
import { appEnv } from "../../config/env";
import { getAdminAuthSession } from "../auth/session";
import { type ApiEnvelope } from "../auth/types";
import { type CustomerServiceAgent } from "./types";

const buildUrl = (path: string) => {
  return `${appEnv.apiBaseUrl}${path}`;
};

const buildAuthHeader = (accessToken: string) => {
  return {
    Authorization: `Bearer ${accessToken}`
  };
};

const ensureAccessToken = (accessToken?: string) => {
  if (accessToken && accessToken.trim()) return accessToken;
  const session = getAdminAuthSession();
  if (session?.accessToken) return session.accessToken;
  throw new Error("未登录或登录已失效");
};

const unwrapEnvelope = async <TData>(response: Response) => {
  const json = (await response.json()) as ApiEnvelope<TData>;
  if (!response.ok || json.code !== 0 || json.data == null) {
    throw new Error(json.message || `Request failed with status ${response.status}`);
  }
  return json.data;
};

export const requestCustomerServiceAgents = async (
  accessToken: string,
  filters?: { keyword?: string; disabled?: boolean; page?: number; pageSize?: number }
) => {
  const token = ensureAccessToken(accessToken);
  const search = new URLSearchParams();
  if (filters?.keyword?.trim()) {
    search.set("keyword", filters.keyword.trim());
  }
  if (filters?.disabled !== undefined) {
    search.set("disabled", filters.disabled ? "true" : "false");
  }
  if (filters?.page) {
    search.set("page", String(filters.page));
  }
  if (filters?.pageSize) {
    search.set("pageSize", String(filters.pageSize));
  }
  const query = search.toString();
  const url = query ? `/customer-service/agents?${query}` : "/customer-service/agents";

  const response = await fetch(buildUrl(url), {
    method: "GET",
    headers: {
      "Content-Type": "application/json",
      ...buildAuthHeader(token)
    }
  });

  return unwrapEnvelope<{ items: CustomerServiceAgent[]; total: number }>(response);
};

type UploadResult = { id: string; url: string; originalName: string; mimeType: string };

type UploadUrlData =
  | { mode: "direct" }
  | {
      mode: "cos";
      uploadUrl: string;
      formFields: Record<string, string>;
      fileId: string;
      accessUrl: string;
    };

/**
 * 上传文件。优先走云托管对象存储直传（绕开服务网关 1MB 请求体限制）：
 * 先向后端换取直传凭证，再把文件直接 POST 到对象存储；后端不可用对象存储时
 * 商品图片回退到持久化接口，其他业务沿用原上传接口。
 */
export const requestUploadFile = async (
  accessToken: string,
  file: File,
  purpose: "product" | "general" = "general"
): Promise<UploadResult> => {
  const token = ensureAccessToken(accessToken);

  const metaResponse = await fetch(
    buildUrl(purpose === "product" ? "/files/product-upload-url" : "/files/upload-url"),
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...buildAuthHeader(token)
      },
      body: JSON.stringify({ filename: file.name })
    }
  );
  const meta = await unwrapEnvelope<UploadUrlData>(metaResponse);

  if (meta.mode === "cos") {
    const cosForm = new FormData();
    Object.entries(meta.formFields).forEach(([key, value]) => cosForm.append(key, value));
    // file 字段必须最后追加（COS 要求 file 在表单字段之后）。
    cosForm.append("file", file);

    // 浏览器可能因跨域策略拒绝读取已成功上传的响应。仅在本次凭证对应的图片可解码时继续。
    let cosResponse: Response | undefined;
    try {
      cosResponse = await fetch(meta.uploadUrl, { method: "POST", body: cosForm });
    } catch (error) {
      if (!(error instanceof TypeError)) throw error;
    }
    if (cosResponse && !cosResponse.ok) {
      throw new Error(`上传到对象存储失败：${cosResponse.status}`);
    }
    await verifyPublicImage(meta.accessUrl, cosResponse ? "上传图片" : "未收到云存储响应，且图片");
    return {
      id: meta.fileId,
      url: meta.accessUrl,
      originalName: file.name,
      mimeType: file.type
    };
  }

  if (file.size > 5 * 1024 * 1024) throw new Error("图片最大 5 MB，请压缩后上传");
  const formData = new FormData();
  formData.append("file", file);
  const response = await fetch(
    buildUrl(purpose === "product" ? "/files/product-image" : "/files/upload"),
    {
      method: "POST",
      headers: {
        ...buildAuthHeader(token)
      },
      body: formData
    }
  );
  if (purpose === "product" && response.status === 404)
    throw new Error("云端尚未启用商品图片持久化，请部署新版 API 或启用 COS");
  if (response.status === 413) throw new Error("图片超过上传限制，请压缩或启用 COS");
  const uploaded = await unwrapEnvelope<UploadResult>(response);
  await verifyPublicImage(uploaded.url, "上传图片");
  return uploaded;
};

export const requestCreateCustomerServiceAgent = async (
  accessToken: string,
  body: {
    nickname: string;
    wechatId: string;
    avatarUrl: string;
    wechatQrUrl: string;
    loginName?: string;
    resetLogin?: boolean;
  }
) => {
  const token = ensureAccessToken(accessToken);
  const response = await fetch(buildUrl("/customer-service/agents"), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...buildAuthHeader(token)
    },
    body: JSON.stringify(body)
  });

  return unwrapEnvelope<CustomerServiceAgent>(response);
};

export const requestCustomerServiceAgent = async (accessToken: string, agentId: string) => {
  const token = ensureAccessToken(accessToken);
  const response = await fetch(
    buildUrl(`/customer-service/agents/${encodeURIComponent(agentId)}`),
    {
      method: "GET",
      headers: {
        "Content-Type": "application/json",
        ...buildAuthHeader(token)
      }
    }
  );

  return unwrapEnvelope<CustomerServiceAgent>(response);
};

export const requestUpdateCustomerServiceAgent = async (
  accessToken: string,
  agentId: string,
  body: {
    nickname: string;
    wechatId: string;
    avatarUrl: string;
    wechatQrUrl: string;
    loginName?: string;
    resetLogin?: boolean;
  }
) => {
  const token = ensureAccessToken(accessToken);
  const response = await fetch(
    buildUrl(`/customer-service/agents/${encodeURIComponent(agentId)}`),
    {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        ...buildAuthHeader(token)
      },
      body: JSON.stringify(body)
    }
  );

  return unwrapEnvelope<CustomerServiceAgent>(response);
};

export const requestDisableCustomerServiceAgent = async (
  accessToken: string,
  agentId: string,
  syncLogin = false
) => {
  const token = ensureAccessToken(accessToken);
  const response = await fetch(
    buildUrl(`/customer-service/agents/${encodeURIComponent(agentId)}/disable`),
    {
      body: JSON.stringify({ syncLogin }),
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        ...buildAuthHeader(token)
      }
    }
  );

  return unwrapEnvelope<{ success: true }>(response);
};

export const requestEnableCustomerServiceAgent = async (accessToken: string, agentId: string) => {
  const token = ensureAccessToken(accessToken);
  const response = await fetch(
    buildUrl(`/customer-service/agents/${encodeURIComponent(agentId)}/enable`),
    {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        ...buildAuthHeader(token)
      }
    }
  );

  return unwrapEnvelope<{ success: true }>(response);
};

export async function agentRequest<T>(
  action: "status" | "probe" | "publish" | "knowledge" | "preview",
  body?: object
) {
  const res = await fetch(buildUrl("/customer-service/agent/" + action), {
    method: body ? "POST" : "GET",
    cache: "no-store",
    headers: { "Content-Type": "application/json", ...buildAuthHeader(ensureAccessToken()) },
    body: body ? JSON.stringify(body) : undefined
  });
  if (action === "probe" && !res.ok) {
    // 只展示管理接口给出的诊断字段，不把代理服务器的错误页当作模型响应。
    const info = (await res.json().catch(() => null)) as {
      target?: string;
      message?: string;
      upstreamStatus?: number;
      providerCode?: string;
      traceId?: string;
    } | null;
    const detail = info?.target === "embedding" || info?.target === "deepseek";
    const fallback =
      res.status === 401
        ? "后台登录已过期，请重新登录"
        : res.status === 403
          ? "没有模型检测权限"
          : res.status === 429
            ? "正在检测，请稍候"
            : res.status === 504
              ? "网关超时，请稍后重试"
              : "检测接口不可用，请核对 API 版本与运行日志";
    throw Error(
      [
        detail && info.message ? info.message : fallback,
        detail && info.upstreamStatus
          ? "模型服务 HTTP " + info.upstreamStatus
          : "检测接口 HTTP " + res.status,
        detail ? info.providerCode : null,
        info?.traceId ? "请求编号 " + info.traceId : null
      ]
        .filter(Boolean)
        .join(" · ")
    );
  }
  if (res.status === 429) throw Error("操作过快，请稍后再试");
  if (res.status === 504) throw Error("请求超时，请先刷新核对结果");
  return unwrapEnvelope<T>(res);
}
