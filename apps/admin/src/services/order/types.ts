export type OrderStatus =
  | "pendingPay"
  | "pendingTake"
  | "serving"
  | "pendingDone"
  | "done"
  | "cancelled";

export type RefundStatus = "none" | "pending" | "approved" | "rejected";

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

export type Order = {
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
  complaintConfirmed?: boolean | null;
  specSnapshot?: unknown;
  appointment?: string;
  nudgedAt?: string;
  staffAfter?: number;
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
  productId: string;
  revision: string;
  dispatchLog?: string | null;
  rating?: number | null;
  review?: string | null;
  complaint?: string | null;
  resolution?: string | null;
  id: string;
  orderNo: string;
  status: OrderStatus;
  refundProcessing?: boolean;
  refundPhase?: string | null;
  refundError?: string | null;
  refundRetries?: number;
  refundNextAt?: string | null;
  refundNo?: string | null;
  refundAccepted?: boolean;
  paymentAlert?: string | null;
  refundStatus: RefundStatus;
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
  progress: OrderProgressStep[];
  deliveries: OrderDeliveryItem[];
  createdBy: string;
  /** 下单用户 ID，未绑定用户时为空字符串。 */
  userId: string;
  /** 下单用户展示名（昵称，无昵称回退脱敏手机号）；为空串时仅展示 id */
  creatorName: string;
  preferredWorkerName?: string;
  assignedWorkerId: string;
};

export function refundLabel(row: Order) {
  if (!row.refundProcessing) return "退款待审核";
  switch (row.refundPhase) {
    case "insufficient":
      return row.refundNextAt ? "余额不足 · 待补款" : "余额不足 · 需人工处理";
    case "processing":
      return "微信退款处理中";
    case "missing":
      return "未查到退款单";
    case "unknown":
      return row.refundNextAt ? "退款待确认" : "需人工核对";
    case "manual":
      return "退款异常";
    default:
      return "待核对原退款单";
  }
}
