export type OrderStatus =
  | "pendingPay"
  | "pendingTake"
  | "serving"
  | "pendingDone"
  | "done"
  | "cancelled";

export type OrderProgressStep = {
  key: "pendingTake" | "serving" | "pendingDone" | "done";
  label: string;
  done: boolean;
};

export type OrderDeliveryItem = {
  id: string;
  text: string;
  done: boolean;
};

/** 退款申请状态（业务闭环，非微信支付真实退款） */
export type RefundStatus = "none" | "pending" | "approved" | "rejected";

export type Order = {
  unread?: boolean;
  gameId: string;
  region: string;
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
  status: OrderStatus;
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
  workerFeePct?: number | null;
  discountFen?: number;
  paidAmount: number;
  progress: OrderProgressStep[];
  deliveries: OrderDeliveryItem[];
  createdBy: string;
  /** 下单用户展示名（昵称，无昵称回退脱敏手机号）；未 join 用户时为空串 */
  creatorName: string;
  /** 下单用户（小程序 JWT sub）；种子订单可为空串 */
  userId: string;
  /** 来源商品 ID */
  productId: string;
  refundProcessing?: boolean;
  paymentAlert?: string | null;
  refundStatus: RefundStatus;
  /** 接单打手用户 ID（JWT sub）；空串表示未分配 */
  preferredWorkerName?: string;
  remind?: number;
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
  complaintConfirmed?: boolean | null;
  specSnapshot?: unknown;
  appointment?: string;
  nudgedAt?: string;
  assignedWorkerId: string;
  /** 打手接单时间展示文案；未接单为空串 */
  assignedAt: string;
  /** 订单完成时间 ISO8601（老板确认结单后）；未完成为空串 */
  completedAt: string;
  /** 微信支付成功后的微信订单号（展示/对账） */
  wxTransactionId?: string;
};

/** 打手端订单 Tab：进行中（含待验收） / 已完成 */
export type WorkerOrderBucket = "processing" | "completed" | "all";

/** 打手侧视角阶段（与老板端 OrderStatus 映射） */
export type WorkerOrderStage = "pool" | "serving" | "pending_done" | "done";

/** 小程序订单 Tab 数量统计（不含「已完成」独立 Tab） */
export type MiniOrderTabCounts = {
  all: number;
  pendingPay: number;
  pendingTake: number;
  serving: number;
  pendingDone: number;
  cancelled: number;
  /** 退款/售后（退款申请中或已通过） */
  refundAfterSale: number;
};

/** 打手端订单列表 Tab 数量 */
export type WorkerOrderTabCounts = {
  processing: number;
  completed: number;
  all: number;
};
