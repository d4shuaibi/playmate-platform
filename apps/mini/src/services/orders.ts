import { QueryParams } from "../utils/query-params";
import { getToken } from "../utils/session";
import { request } from "./http";
import { apiPaths } from "./api-paths";

/** 与后端 `OrderStatus` 对齐 */
export type MiniOrderStatus =
  | "pendingPay"
  | "pendingTake"
  | "serving"
  | "pendingDone"
  | "done"
  | "cancelled";

export type MiniRefundStatus = "none" | "pending" | "approved" | "rejected";

export type MiniOrderProgressStep = {
  key: "pendingTake" | "serving" | "pendingDone" | "done";
  label: string;
  done: boolean;
};

export type MiniOrderDeliveryItem = {
  id: string;
  text: string;
  done: boolean;
};

/** 小程序订单行（与后端 Order 一致） */
export type MiniOrder = {
  unread?: boolean;
  gameId: string;
  region: string;
  timer?: {
    duration: number;
    elapsed: number;
    pause: number;
    paused: boolean;
    request: string | null;
    reason: string | null;
    running: boolean;
    at: number;
  };
  specSnapshot?: unknown;
  appointment?: string;
  remind?: number;
  nudgedAt?: string;
  note: string;
  rules?: string | null;
  workerName: string;
  allowReplacement?: boolean;
  needsChoice?: boolean;
  waitSeconds?: number;
  proofCount?: number;
  deliveryNote?: string;
  startNudge?: string;
  startAlert?: number;
  changeRequest?: { state: string; text: string; extra: number } | null;
  assessment?: { reason: string; responsibility: string; suggest: string; minutes: number } | null;
  acceptedAt?: string;
  startRequestedAt?: string;
  refundReason?: string | null;
  autoHours?: number;
  reminderStep?: number;
  earnings?: {
    gross: number;
    fee: number;
    deposit: number;
    net: number;
    rate: number;
    held: number;
  };
  startedAt?: string;
  submittedAt?: string;
  disputeReason?: string;
  disputeResult?: string;
  paidTime?: string;
  revision: string;
  dispatchLog?: string | null;
  rating?: number | null;
  review?: string | null;
  complaint?: string | null;
  resolution?: string | null;
  id: string;
  orderNo: string;
  status: MiniOrderStatus;
  packageTag: string;
  serviceTitle: string;
  gamePlatform?: "pc" | "mobile";
  gameName?: string;
  categoryName?: string;
  amount: number;
  quantityText: string;
  coverImage: string;
  createdAt: string;
  payMethod: string;
  discountFen?: number;
  paidAmount: number;
  progress: MiniOrderProgressStep[];
  deliveries: MiniOrderDeliveryItem[];
  createdBy: string;
  userId: string;
  productId: string;
  refundProcessing?: boolean;
  refundStatus: MiniRefundStatus;
  preferredWorkerName?: string;
  assignedWorkerId: string;
  assignedAt: string;
  completedAt: string;
  /** 微信支付单号（若有） */
  wxTransactionId?: string;
};

export type MiniOrderTabCounts = {
  all: number;
  pendingPay: number;
  pendingTake: number;
  serving: number;
  pendingDone: number;
  cancelled: number;
  refundAfterSale: number;
};

const EMPTY_TAB_COUNTS: MiniOrderTabCounts = {
  all: 0,
  pendingPay: 0,
  pendingTake: 0,
  serving: 0,
  pendingDone: 0,
  cancelled: 0,
  refundAfterSale: 0
};

export type FetchMiniOrdersParams = {
  keyword?: string;
  status?: MiniOrderStatus;
  page?: number;
  pageSize?: number;
};

/**
 * 拉取当前登录用户订单列表；同一响应内携带各 Tab 订单数量。
 */
type MiniOrdersPage = { items: MiniOrder[]; total: number; counts: MiniOrderTabCounts };

let defaultOrdersCache: MiniOrdersPage | null = null;
let defaultOrdersTask: Promise<MiniOrdersPage> | null = null;
let defaultOrdersToken = "";

const isDefaultOrdersQuery = (params?: FetchMiniOrdersParams) =>
  !params?.keyword?.trim() &&
  !params?.status &&
  (params?.page == null || params.page === 1) &&
  (params?.pageSize == null || params.pageSize === 50);

/** 登录用户的默认订单列表，供订单页首屏直接展示 */
export const peekDefaultMiniOrders = () => {
  const token = getToken() ?? "";
  if (!token || token !== defaultOrdersToken) return null;
  return defaultOrdersCache;
};

const loadMiniOrders = async (params?: FetchMiniOrdersParams): Promise<MiniOrdersPage> => {
  const token = getToken() ?? "";
  if (isDefaultOrdersQuery(params) && defaultOrdersTask && token === defaultOrdersToken) {
    return defaultOrdersTask;
  }

  const task = (async () => {
    const search = new QueryParams();
    if (params?.keyword?.trim()) search.set("keyword", params.keyword.trim());
    if (params?.status) search.set("status", params.status);
    if (params?.page != null) search.set("page", String(params.page));
    if (params?.pageSize != null) search.set("pageSize", String(params.pageSize));
    const query = search.toString();
    const path = query ? `${apiPaths.miniOrders}?${query}` : apiPaths.miniOrders;
    const res = await request<{ items: MiniOrder[]; total: number; counts: MiniOrderTabCounts }>(
      path
    );
    const counts = res.data.counts ?? EMPTY_TAB_COUNTS;
    const page = { items: res.data.items ?? [], total: res.data.total ?? 0, counts };

    return page;
  })();

  if (isDefaultOrdersQuery(params)) {
    if (defaultOrdersToken !== token) defaultOrdersCache = null;
    defaultOrdersToken = token;
    const running = task
      .then((page) => {
        if (defaultOrdersTask === running && token && getToken() === token)
          defaultOrdersCache = page;
        return page;
      })
      .finally(() => {
        if (defaultOrdersTask === running) defaultOrdersTask = null;
      });
    defaultOrdersTask = running;
    return running;
  }

  return task;
};

export const fetchMiniOrders = async (params?: FetchMiniOrdersParams): Promise<MiniOrdersPage> =>
  loadMiniOrders(params);

/** 订单详情（需登录且仅能查看本人订单） */
export const fetchMiniOrderDetail = async (orderId: string): Promise<MiniOrder> => {
  const res = await request<MiniOrder>(`${apiPaths.miniOrders}/${encodeURIComponent(orderId)}`);
  return res.data;
};

/** 创建订单（待付款），返回完整订单 */
export type AvailableWorker = {
  busy?: string;
  average?: number | null;
  workerCode: string;
  bio: string | null;
  completed: number;
  rating: number | null;
  reviews: number;
  id: string;
  name: string;
  grade: string;
  avatarUrl: string | null;
};
export async function listAvailableWorkers(productId: string, after: string) {
  return (
    await request<{ items: AvailableWorker[]; hasMore: boolean }>(
      apiPaths.miniOrders +
        "/available-workers?productId=" +
        encodeURIComponent(productId) +
        "&after=" +
        encodeURIComponent(after)
    )
  ).data;
}
export const createMiniOrder = async (body: {
  allowReplacement?: boolean;
  couponId?: string;
  discountFen?: number;
  preferredWorkerId?: string;
  requestId: string;
  productId: string;
  gameId: string;
  region: string;
  appointment?: string;
  note: string;
  autoHours?: number;
  accepted: boolean;
  price: number;
  rules: string;
}): Promise<MiniOrder> => {
  const res = await request<MiniOrder>(apiPaths.miniOrders, {
    method: "POST",
    body
  });
  return res.data;
};

/** 申请退款 */
export const requestMiniOrderRefund = async (
  orderId: string,
  reason: string
): Promise<{ success: true }> => {
  const res = await request<{ success: true }>(
    `${apiPaths.miniOrders}/${encodeURIComponent(orderId)}/refund`,
    { method: "POST", body: { reason } }
  );
  return res.data;
};

/** 老板确认结单（陪玩服务场景：pendingDone → done） */
export const confirmMiniOrderClose = async (orderId: string): Promise<MiniOrder> => {
  const res = await request<MiniOrder>(
    `${apiPaths.miniOrders}/${encodeURIComponent(orderId)}/confirm-close`,
    { method: "POST" }
  );
  return res.data;
};

/** POST /api/mini/orders/:id/wechat-prepay */
export type MiniWechatPrepayResult =
  | { mockPaid: true }
  | {
      mockPaid: false;
      payment: {
        appId?: string;
        timeStamp: string;
        nonceStr: string;
        package: string;
        signType: "RSA";
        paySign: string;
      };
    };

/**
 * 微信支付预下单：未配置商户或 WECHAT_PAY_DEV_SIMULATE 时为模拟支付成功。
 */
export const requestMiniWechatPrepay = async (orderId: string): Promise<MiniWechatPrepayResult> => {
  const res = await request<MiniWechatPrepayResult>(
    `${apiPaths.miniOrders}/${encodeURIComponent(orderId)}/wechat-prepay`,
    { method: "POST" }
  );
  return res.data;
};

/**
 * POST /api/mini/orders/:id/sync-pay-state
 * 支付成功后主动查单同步状态，兜底微信异步通知延迟，返回最新订单。
 */
export const syncMiniOrderPayState = async (orderId: string): Promise<MiniOrder> => {
  const res = await request<MiniOrder>(
    `${apiPaths.miniOrders}/${encodeURIComponent(orderId)}/sync-pay-state`,
    { method: "POST" }
  );
  return res.data;
};

export async function sendFeedback(
  id: string,
  kind: "review" | "complaint",
  text: string,
  rating?: number
) {
  return (
    await request<MiniOrder>(apiPaths.miniOrders + "/" + encodeURIComponent(id) + "/feedback", {
      method: "POST",
      body: { kind, text, rating }
    })
  ).data;
}

export async function gameAccount(
  productId: string,
  body?: { gameId: string; region: string } | { remove: true }
) {
  return (
    await request<{ gameId: string; region: string } | null>(
      apiPaths.miniOrders + "/game-account/" + encodeURIComponent(productId),
      body ? { method: "POST", body } : {}
    )
  ).data;
}
export async function updateFulfillment(
  id: string,
  action: "dispatch-choice" | "dispute",
  body: Record<string, unknown>
) {
  return (
    await request<MiniOrder>(apiPaths.miniOrders + "/" + encodeURIComponent(id) + "/" + action, {
      method: "POST",
      body
    })
  ).data;
}
export async function fetchProof(id: string, index: number) {
  return (
    await request<string>(apiPaths.miniOrders + "/" + encodeURIComponent(id) + "/evidence/" + index)
  ).data;
}
