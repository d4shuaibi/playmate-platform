import type { BizOrder } from "@prisma/client";
import { RefundApiError, type WechatPayService } from "./wechat-pay.service";

export type RefundAction = "approve" | "query" | "retry" | "auto";
type Outcome =
  | {
      phase: "insufficient" | "processing" | "unknown" | "manual" | "missing";
      error?: string;
      minutes?: number;
      refundId?: string;
    }
  | { phase: "success"; refundId: string };

export function matchesRefundAmount(row: BizOrder, result: Record<string, unknown>) {
  const amount = result.amount as
    | { refund?: number; total?: number; currency?: string }
    | undefined;
  return (
    amount?.refund === Math.round(Number(row.paidAmount) * 100) &&
    amount.total === Math.round(Number(row.amount) * 100) &&
    (!amount.currency || amount.currency === "CNY")
  );
}

// 查询按钮永不发起扣款。即使缺少回调，已被微信受理的单也只查不重发。
export async function runRefund(
  pay: WechatPayService,
  row: BizOrder,
  no: string,
  action: RefundAction
): Promise<Outcome> {
  const confirmed = !!row.refundProviderId || row.refundPhase === "processing";
  const manual = (error: string): Outcome => ({ phase: "manual", error });
  try {
    if (pay.shouldSimulateImmediatePay()) {
      if (row.wxTransactionId !== "SIMULATED" || action !== "approve")
        return manual("LIVE_CONFIG_REQUIRED");
      return { phase: "success", refundId: "SIMULATED" };
    }
    let result: { status: string; refundId: string };
    const existing = row.refundNo ? await pay.queryRefund(no) : null;
    if (existing) {
      if (
        existing.out_trade_no !== (row.merchantTradeNo || row.id) ||
        existing.out_refund_no !== no ||
        !matchesRefundAmount(row, existing) ||
        typeof existing.refund_id !== "string" ||
        !existing.refund_id ||
        (row.refundProviderId && row.refundProviderId !== existing.refund_id) ||
        (row.wxTransactionId && row.wxTransactionId !== existing.transaction_id)
      )
        return manual("MISMATCH");
      result = { status: String(existing.status), refundId: existing.refund_id };
    } else {
      if (confirmed) return manual("ACCEPTED_NOT_FOUND");
      if (action === "query") {
        if (row.refundPhase === "insufficient")
          return { phase: "insufficient", error: "NOT_ENOUGH" };
        return { phase: "missing", error: "RESOURCE_NOT_EXISTS" };
      }
      if (action === "auto" && !["unknown", "insufficient"].includes(row.refundPhase ?? ""))
        return manual("CHECK_REQUIRED");
      result = await pay.refund({
        outTradeNo: row.merchantTradeNo || row.id,
        outRefundNo: no,
        refundFen: Math.round(Number(row.paidAmount) * 100),
        totalFen: Math.round(Number(row.amount) * 100),
        reason: "用户申请退款"
      });
    }
    if (!result.refundId) return manual("INVALID_RESPONSE");
    switch (result.status) {
      case "SUCCESS":
        return { phase: "success", refundId: result.refundId };
      case "PROCESSING":
        return { phase: "processing", refundId: result.refundId, minutes: 1 };
      default:
        return {
          ...manual(
            ["CLOSED", "ABNORMAL"].includes(result.status) ? result.status : "INVALID_STATUS"
          ),
          refundId: result.refundId
        };
    }
  } catch (e) {
    const code = e instanceof RefundApiError ? e.providerCode : "NETWORK_OR_CONFIG";
    if (e instanceof RefundApiError) {
      if (e.stage === "申请" && e.status === 403 && code === "NOT_ENOUGH")
        return { phase: "insufficient", error: code, minutes: 30 };
      if (e.status < 500 && e.status !== 429 && e.status !== 408) return manual(code);
    }
    if (confirmed) return { phase: "processing", error: code, minutes: 2 };
    return {
      phase: row.refundPhase === "insufficient" ? "insufficient" : "unknown",
      error: code,
      minutes: row.refundPhase === "insufficient" ? 30 : 2
    };
  }
}
