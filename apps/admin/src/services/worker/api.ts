import { appEnv } from "../../config/env";
import { type ApiEnvelope } from "../auth/types";
import { getAdminAuthSession } from "../auth/session";
import {
  type Worker,
  type WorkerJoinApplication,
  type WorkerJoinStatus,
  type WorkerStatus
} from "./types";

const buildUrl = (path: string) => {
  return `${appEnv.apiBaseUrl}${path}`;
};

export async function uploadDocument(token: string, userId: string, file: File) {
  const body = new FormData();
  body.append("file", file);
  return unwrapEnvelope<{ url: string }>(
    await fetch(buildUrl("/files/documents/" + encodeURIComponent(userId)), {
      method: "POST",
      headers: { Authorization: "Bearer " + token },
      body
    })
  );
}

export async function documentPreview(token: string, ref?: string) {
  if (!ref) return "";
  const legacy = ref.match(/\/api\/files\/cos\/([\w-]+)$/);
  const id = legacy
    ? "legacy/" + legacy[1]
    : ref.startsWith("private:")
      ? encodeURIComponent(ref.slice(8))
      : "";
  if (!id) return "";
  const response = await fetch(buildUrl("/files/documents/" + id), {
    headers: { Authorization: "Bearer " + token },
    cache: "no-store"
  });
  if (!response.ok) return "";
  const blob = await response.blob();
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
    reader.onerror = () => reject(new Error("证件预览失败"));
    reader.readAsDataURL(blob);
  });
}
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

export const requestWorkerApplications = async (
  accessToken: string,
  filters?: { keyword?: string; status?: WorkerJoinStatus; page?: number; pageSize?: number }
) => {
  const token = ensureAccessToken(accessToken);
  const search = new URLSearchParams();
  if (filters?.keyword?.trim()) search.set("keyword", filters.keyword.trim());
  if (filters?.status) search.set("status", filters.status);
  if (filters?.page) search.set("page", String(filters.page));
  if (filters?.pageSize) search.set("pageSize", String(filters.pageSize));
  const qs = search.toString();
  const path = qs ? `/worker-applications?${qs}` : "/worker-applications";
  const res = await fetch(buildUrl(path), {
    method: "GET",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }
  });
  return unwrapEnvelope<{ items: WorkerJoinApplication[]; total: number }>(res);
};

export const requestAuditWorkerApplication = async (
  accessToken: string,
  applicationId: string,
  input: { grade?: string; action: "approve" | "reject"; rejectReason?: string }
) => {
  const token = ensureAccessToken(accessToken);
  const res = await fetch(
    buildUrl(`/worker-applications/${encodeURIComponent(applicationId)}/audit`),
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify(input)
    }
  );
  return unwrapEnvelope<{ success: true; workerId?: string }>(res);
};

export const requestWorkers = async (
  accessToken: string,
  filters?: {
    keyword?: string;
    joinStatus?: WorkerJoinStatus;
    status?: WorkerStatus;
    page?: number;
    pageSize?: number;
  }
) => {
  const token = ensureAccessToken(accessToken);
  const search = new URLSearchParams();
  if (filters?.keyword?.trim()) search.set("keyword", filters.keyword.trim());
  if (filters?.joinStatus) search.set("joinStatus", filters.joinStatus);
  if (filters?.status) search.set("status", filters.status);
  if (filters?.page) search.set("page", String(filters.page));
  if (filters?.pageSize) search.set("pageSize", String(filters.pageSize));
  const qs = search.toString();
  const path = qs ? `/workers?${qs}` : "/workers";
  const res = await fetch(buildUrl(path), {
    method: "GET",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }
  });
  return unwrapEnvelope<{ items: Worker[]; total: number }>(res);
};

export const requestWorker = async (accessToken: string, workerId: string) => {
  const token = ensureAccessToken(accessToken);
  const res = await fetch(buildUrl(`/workers/${encodeURIComponent(workerId)}`), {
    method: "GET",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }
  });
  return unwrapEnvelope<Worker>(res);
};

/** 修改打手身份证信息 / 现居住地信息（留底） */
export const requestUpdateWorker = async (
  accessToken: string,
  workerId: string,
  input: {
    idNo?: string;
    workerNickname?: string;
    workerAvatar?: string;
    bio?: string;

    maps?: string;
    skills?: string;
    voice?: string;
    experience?: string;
    album?: string[];
    address?: string;
    idCardFrontUrl?: string;
    idCardBackUrl?: string;
  }
) => {
  const token = ensureAccessToken(accessToken);
  const res = await fetch(buildUrl(`/workers/${encodeURIComponent(workerId)}`), {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify(input)
  });
  return unwrapEnvelope<Worker>(res);
};

export const requestDisableWorker = async (accessToken: string, workerId: string) => {
  const token = ensureAccessToken(accessToken);
  const res = await fetch(buildUrl(`/workers/${encodeURIComponent(workerId)}/disable`), {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }
  });
  return unwrapEnvelope<{ success: true }>(res);
};

export const requestEnableWorker = async (accessToken: string, workerId: string) => {
  const token = ensureAccessToken(accessToken);
  const res = await fetch(buildUrl(`/workers/${encodeURIComponent(workerId)}/enable`), {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }
  });
  return unwrapEnvelope<{ success: true }>(res);
};

export async function changeGrade(token: string, id: string, grade: string) {
  const res = await fetch(buildUrl("/workers/" + encodeURIComponent(id) + "/grade"), {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
    body: JSON.stringify({ grade })
  });
  return unwrapEnvelope<{ success: true }>(res);
}

export async function workerServices(token: string, id: string) {
  return unwrapEnvelope<{ label: string; value: string; selected: boolean }[]>(
    await fetch(buildUrl("/workers/" + encodeURIComponent(id) + "/services"), {
      headers: { Authorization: "Bearer " + token }
    })
  );
}

export async function saveServices(token: string, id: string, productIds: string[]) {
  return unwrapEnvelope<{ success: boolean }>(
    await fetch(buildUrl("/workers/" + encodeURIComponent(id) + "/services"), {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
      body: JSON.stringify({ productIds })
    })
  );
}
