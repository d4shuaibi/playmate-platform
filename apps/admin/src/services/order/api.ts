import { appEnv } from "../../config/env";
import { getAdminAuthSession } from "../auth/session";
import { type ApiEnvelope } from "../auth/types";
import { type Order, type OrderStatus } from "./types";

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

export const requestOrders = async (
  accessToken: string,
  filters?: {
    queue?: string;
    keyword?: string;
    status?: OrderStatus;
    page?: number;
    pageSize?: number;
  }
) => {
  const token = ensureAccessToken(accessToken);
  const search = new URLSearchParams();
  if (filters?.queue) search.set("queue", filters.queue);
  if (filters?.keyword?.trim()) search.set("keyword", filters.keyword.trim());
  if (filters?.status) search.set("status", filters.status);
  if (filters?.page) search.set("page", String(filters.page));
  if (filters?.pageSize) search.set("pageSize", String(filters.pageSize));
  const query = search.toString();
  const url = query ? `/orders?${query}` : "/orders";

  const response = await fetch(buildUrl(url), {
    method: "GET",
    headers: {
      "Content-Type": "application/json",
      ...buildAuthHeader(token)
    }
  });

  return unwrapEnvelope<{ items: Order[]; total: number }>(response);
};

export const requestOrderDetail = async (accessToken: string, orderId: string) => {
  const token = ensureAccessToken(accessToken);
  const response = await fetch(buildUrl(`/orders/${encodeURIComponent(orderId)}`), {
    method: "GET",
    headers: {
      "Content-Type": "application/json",
      ...buildAuthHeader(token)
    }
  });

  return unwrapEnvelope<Order>(response);
};

export const postRefundDecision = async (
  accessToken: string,
  orderId: string,
  decision: "approve" | "reject" | "query" | "retry"
) => {
  const token = ensureAccessToken(accessToken);
  const response = await fetch(
    buildUrl(`/orders/${encodeURIComponent(orderId)}/refund/${decision}`),
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...buildAuthHeader(token)
      }
    }
  );

  return unwrapEnvelope<Order>(response);
};

/** 通过退款申请（退款 + 取消订单） */
export const requestApproveRefund = (accessToken: string, orderId: string) =>
  postRefundDecision(accessToken, orderId, "approve");

/** 驳回退款申请 */
export const requestRejectRefund = (accessToken: string, orderId: string) =>
  postRefundDecision(accessToken, orderId, "reject");

/** 取消未支付订单 */
export const requestCancelOrder = async (accessToken: string, orderId: string) => {
  const token = ensureAccessToken(accessToken);
  const response = await fetch(buildUrl(`/orders/${encodeURIComponent(orderId)}/cancel`), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...buildAuthHeader(token)
    }
  });

  return unwrapEnvelope<Order>(response);
};

/** 指派 / 改派订单给打手（workerId 为打手账号的 userId） */
export const requestAssignOrder = async (
  accessToken: string,
  orderId: string,
  workerId: string,
  revision: string
) => {
  const token = ensureAccessToken(accessToken);
  const response = await fetch(buildUrl(`/orders/${encodeURIComponent(orderId)}/assign`), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...buildAuthHeader(token)
    },
    body: JSON.stringify({ workerId, revision })
  });

  return unwrapEnvelope<Order>(response);
};

/** 撤销指派 */
export const requestUnassignOrder = async (
  accessToken: string,
  orderId: string,
  revision: string
) => {
  const token = ensureAccessToken(accessToken);
  const response = await fetch(buildUrl(`/orders/${encodeURIComponent(orderId)}/unassign`), {
    method: "POST",
    body: JSON.stringify({ revision }),
    headers: {
      "Content-Type": "application/json",
      ...buildAuthHeader(token)
    }
  });

  return unwrapEnvelope<Order>(response);
};

export async function resolveComplaint(token: string, id: string, result: string) {
  return unwrapEnvelope<Order>(
    await fetch(buildUrl("/orders/" + encodeURIComponent(id) + "/resolve"), {
      method: "POST",
      headers: { "Content-Type": "application/json", ...buildAuthHeader(ensureAccessToken(token)) },
      body: JSON.stringify({ result })
    })
  );
}

export type DispatchWorker = {
  grade: string;
  services: { productId: string; gameName: string; gamePlatform: string }[];
  userId: string;
  workerNickname?: string;
  workerCode?: string;
  realName: string;
  presenceMode: string;
  shift?: {
    free?: string;
    leave?: boolean;
    noBooking?: boolean;
    finish?: boolean;
    days?: number[];
    start?: number;
    end?: number;
    products?: string[];
  };
  slots?: { start: number; end: number | null }[];
  active: number;
};
export async function requestDispatchWorkers(token: string) {
  return unwrapEnvelope<DispatchWorker[]>(
    await fetch(buildUrl("/orders/dispatch-workers"), {
      headers: buildAuthHeader(ensureAccessToken(token))
    })
  );
}

export async function orderEvidence(token: string, id: string, index: number) {
  return unwrapEnvelope<string>(
    await fetch(buildUrl("/orders/" + encodeURIComponent(id) + "/evidence/" + index), {
      headers: buildAuthHeader(ensureAccessToken(token))
    })
  );
}
export async function settleDispute(token: string, id: string, result: string) {
  return unwrapEnvelope<Order>(
    await fetch(buildUrl("/orders/" + encodeURIComponent(id) + "/dispute-result"), {
      method: "POST",
      headers: { "Content-Type": "application/json", ...buildAuthHeader(ensureAccessToken(token)) },
      body: JSON.stringify({ result })
    })
  );
}

export async function clubRequest<T>(path: string, body?: object) {
  return unwrapEnvelope<T>(
    await fetch(buildUrl("/club/" + path), {
      method: body ? "POST" : "GET",
      headers: { "Content-Type": "application/json", ...buildAuthHeader(ensureAccessToken()) },
      body: body ? JSON.stringify(body) : undefined
    })
  );
}

export async function deskStream(signal: AbortSignal, push: (s: string) => void) {
  const res = await fetch(buildUrl("/club/desk-stream"), {
    signal,
    headers: buildAuthHeader(ensureAccessToken())
  });
  if (!res.ok || !res.body) return;
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  while (!signal.aborted) {
    const { value, done } = await reader.read();
    if (done) return;
    const lines = (buffer + value).split("\n");
    buffer = lines.pop() || "";
    for (const l of lines) if (l.startsWith("data:")) push(l.slice(5).trim());
  }
}
