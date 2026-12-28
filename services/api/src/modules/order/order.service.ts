import { checkReceipt, check } from "./sales.logic";
import { mapRowToProduct } from "../product/product.service";
import type { DeskQuote } from "@prisma/client";
import { officialApp, paymentEnabled } from "../auth/official-config";
import { canReceive, windowOf } from "./shifts";
import { workerPolicy } from "./worker-policy";
import { clock, notify } from "./ops";
import { settings, activity } from "./service-center";
import { reserve, release, settleClub, reverseClub } from "./club";
import { FilesService } from "../files/files.service";
import { workerCode } from "../worker/public-profile";
import {
  deposits,
  split,
  chinaDay,
  creditOrder,
  changeRefund,
  feePercent,
  lockWorker,
  orderShare
} from "../worker/worker-ledger";
import { ConflictException, Injectable, Logger } from "@nestjs/common";
import { createHash, randomBytes } from "crypto";
import type { BizOrder } from "@prisma/client";
import {
  Prisma,
  BizOrderStatus,
  BizRefundStatus,
  WorkerAccountOperationalStatus,
  WorkerJoinApplicationStatus
} from "@prisma/client";
import { decimalLikeToNumber } from "../../lib/decimal-like";
import { PrismaService } from "../../prisma/prisma.service";
import { ProductService } from "../product/product.service";
import {
  MiniOrderTabCounts,
  Order,
  OrderDeliveryItem,
  OrderStatus,
  RefundStatus,
  WorkerOrderBucket,
  WorkerOrderStage,
  WorkerOrderTabCounts
} from "./order.types";
import type { MiniProgramPaymentParams } from "./wechat-pay.service";
import { runRefund, matchesRefundAmount, type RefundAction } from "./refund-flow";
import { WechatPayService } from "./wechat-pay.service";

type ApiEnvelope<T> =
  | { code: 0; message: string; data: T }
  | { code: number; message: string; data: null };

type ListFilters = {
  queue?: string;
  keyword?: string;
  status?: OrderStatus;
  page?: number;
  pageSize?: number;
};

type MiniListFilters = {
  keyword?: string;
  status?: OrderStatus;
  page?: number;
  pageSize?: number;
};

/** POST /api/mini/orders/:id/wechat-prepay */
export type MiniWechatPrepayData =
  | { mockPaid: true }
  | { mockPaid: false; payment: MiniProgramPaymentParams };

type WorkerListFilters = {
  bucket?: WorkerOrderBucket;
  page?: number;
  pageSize?: number;
};

const normalizeKeyword = (value: string | undefined): string => {
  return (value ?? "").trim().toLowerCase();
};

const STATUS_LABEL_MAP: Record<OrderStatus, string> = {
  pendingPay: "待付款",
  pendingTake: "待接单",
  serving: "服务中",
  pendingDone: "待结单",
  done: "已完成",
  cancelled: "已取消"
};

const PROGRESS_TEMPLATE: Array<{
  key: "pendingTake" | "serving" | "pendingDone" | "done";
  label: string;
}> = [
  { key: "pendingTake", label: "待接单" },
  { key: "serving", label: "进行中" },
  { key: "pendingDone", label: "待验收" },
  { key: "done", label: "已完成" }
];

const STATUS_STAGE_INDEX: Record<OrderStatus, number> = {
  pendingPay: -1,
  pendingTake: 0,
  serving: 1,
  pendingDone: 2,
  done: 3,
  cancelled: -1
};

/** 根据订单状态生成进度节点勾选状态 */
const buildProgress = (status: OrderStatus) => {
  const stageIndex = STATUS_STAGE_INDEX[status];
  return PROGRESS_TEMPLATE.map((step, index) => ({
    ...step,
    done: stageIndex >= 0 && index <= stageIndex
  }));
};

/** 北京时间相对 UTC 的偏移（毫秒） */
const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000;

/**
 * 时间展示：固定按北京时间（UTC+8）格式化。
 * 先把 UTC 绝对时刻偏移 +8h，再用 getUTC* 读取，避免依赖后端容器时区。
 */
const formatCreatedAtFromDate = (d: Date): string => {
  const bj = new Date(d.getTime() + BEIJING_OFFSET_MS);
  const yyyy = bj.getUTCFullYear();
  const mm = String(bj.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(bj.getUTCDate()).padStart(2, "0");
  const hh = String(bj.getUTCHours()).padStart(2, "0");
  const mi = String(bj.getUTCMinutes()).padStart(2, "0");
  return `${yyyy}.${mm}.${dd} ${hh}:${mi}`;
};

/** 生成短订单号，便于列表展示 */
const createOrderNo = (): string => {
  const suffix = randomBytes(3).toString("hex").toUpperCase();
  return `ORD-${Date.now().toString(36).toUpperCase()}-${suffix}`;
};

const toOrderStatus = (s: BizOrderStatus): OrderStatus => s as OrderStatus;

const toRefundStatus = (s: BizRefundStatus): RefundStatus => s as RefundStatus;

const toBizOrderStatus = (s: OrderStatus): BizOrderStatus => s as BizOrderStatus;

/** 解析交付项 JSON */
const parseDeliveries = (raw: Prisma.JsonValue): OrderDeliveryItem[] => {
  if (!Array.isArray(raw)) return [];
  const out: OrderDeliveryItem[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const o = item as { id?: unknown; text?: unknown; done?: unknown };
    const id = typeof o.id === "string" ? o.id : "";
    const text = typeof o.text === "string" ? o.text : "";
    const done = Boolean(o.done);
    if (!id || !text) continue;
    out.push({ id, text, done });
  }
  return out;
};

/** 关联用户的下单人展示名：昵称优先，否则脱敏手机号（138****8888），都没有则空串 */
type CreatorUser = { nickname: string | null; phone: string | null } | null;

const resolveCreatorName = (user: CreatorUser): string => {
  const nick = user?.nickname?.trim();
  if (nick) return nick;
  const ph = user?.phone?.replace(/\s/g, "") ?? "";
  if (ph.length >= 7) return `${ph.slice(0, 3)}****${ph.slice(-4)}`;
  return "";
};

const clean = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const isBuyerUnread = ({
  status,
  refundStatus,
  buyerReadState
}: Pick<BizOrder, "status" | "refundStatus" | "buyerReadState">) => {
  if (refundStatus === "pending" || refundStatus === "approved")
    return buyerReadState !== refundStatus;
  return (
    status !== "done" && status !== "cancelled" && buyerReadState !== status + ":" + refundStatus
  );
};

const refundAdmin = (row: BizOrder) => ({
  refundPhase: row.refundPhase,
  refundError: row.refundError,
  refundRetries: row.refundRetries,
  refundNextAt: row.refundNextAt?.toISOString() ?? null,
  refundNo: row.refundNo,
  refundAccepted: !!row.refundProviderId
});
const privateDetails = (row: BizOrder) => ({
  rating: row.rating,
  review: row.review,
  complaint: row.complaint,
  resolution: row.resolution
});
const logDispatch = (row: BizOrder, event: string) =>
  [row.dispatchLog, new Date().toISOString() + " " + event]
    .filter(Boolean)
    .join("\n")
    .slice(-14000);
const waitSeconds = (row: BizOrder) =>
  row.status === "pendingTake"
    ? Math.max(
        0,
        Math.floor((Date.now() - (row.waitSince ?? row.paidAt ?? row.createdAt).getTime()) / 1000)
      )
    : 0;
const mapRowToOrder = (row: BizOrder & { user?: CreatorUser }): Order => {
  const status = toOrderStatus(row.status);
  return {
    id: row.id,
    gameId: row.gameId,
    region: row.region,
    timer: clock(row),
    complaintConfirmed: row.complaintConfirmed,
    specSnapshot: row.specSnapshot,
    appointment: row.appointment?.toISOString(),
    nudgedAt: row.nudgedAt?.toISOString(),
    note: row.note,
    rules: row.rules,
    workerName: row.workerName,
    needsChoice: row.needsChoice,
    allowReplacement: row.allowReplacement,
    paidTime: row.paidAt?.toISOString(),
    waitSeconds: waitSeconds(row),
    startNudge: row.startNudge?.toISOString(),
    startAlert: row.startAlert,
    changeRequest: row.changeRequest as Order["changeRequest"],
    assessment: row.assessment as Order["assessment"],
    acceptedAt: row.acceptedAt?.toISOString(),
    startRequestedAt: row.startRequestedAt?.toISOString(),
    refundReason: row.refundReason,
    autoHours: row.autoHours,
    reminderStep: row.reminderStep,
    startedAt: row.startedAt?.toISOString(),
    submittedAt: row.submittedAt?.toISOString(),
    deliveryNote: row.deliveryNote ?? undefined,
    proofCount: row.proofCount,
    disputeReason: row.disputeReason ?? undefined,
    disputeResult: row.disputeResult ?? undefined,
    discountFen: row.discountFen,
    revision: row.updatedAt.toISOString(),
    orderNo: row.orderNo,
    status,
    packageTag: row.packageTag,
    serviceTitle: row.serviceTitle,
    gamePlatform: row.gamePlatform ?? undefined,
    gameName: row.gameName ?? undefined,
    categoryName: row.categoryName ?? undefined,
    amount: decimalLikeToNumber(row.amount),
    quantityText: row.quantityText,
    coverImage: row.coverImage,
    createdAt: formatCreatedAtFromDate(row.createdAt),
    payMethod: row.payMethod,
    workerFeePct: row.workerFeePct,
    paidAmount: decimalLikeToNumber(row.paidAmount),
    progress: buildProgress(status).map((s) =>
      s.key === "pendingTake" && status === "pendingTake" && !row.assignedWorkerId
        ? { ...s, label: "待分配" }
        : s
    ),
    deliveries: parseDeliveries(row.deliveries),
    createdBy: row.createdBy,
    creatorName: resolveCreatorName(row.user ?? null),
    userId: row.userId ?? "",
    productId: row.productId ?? "",
    refundProcessing: !!row.refundNo && row.refundStatus === "pending",
    paymentAlert: row.paymentAlert,
    refundStatus: toRefundStatus(row.refundStatus),
    preferredWorkerName: row.preferredWorkerName ?? "",
    assignedWorkerId: row.assignedWorkerId ?? "",
    assignedAt: row.assignedAt,
    completedAt: row.completedAt,
    wxTransactionId: row.wxTransactionId ?? undefined
  };
};

/** 打手侧订单阶段（pool=已指派给本人、待开始执行） */
const deriveWorkerStage = (order: Order): WorkerOrderStage => {
  if (order.status === "pendingTake") {
    return "pool";
  }
  if (order.status === "serving") return "serving";
  if (order.status === "pendingDone") return "pending_done";
  if (order.status === "done") return "done";
  return "done";
};

const incomeSumForWorkerOnDay = (
  orders: Pick<
    Order,
    | "status"
    | "assignedWorkerId"
    | "completedAt"
    | "refundStatus"
    | "paidAmount"
    | "workerFeePct"
    | "discountFen"
  >[],
  workerId: string,
  dayPrefix: string
): number => {
  let sum = 0;
  for (const o of orders) {
    if (o.assignedWorkerId !== workerId) continue;
    if (o.status !== "done") continue;
    const iso = (o.completedAt ?? "").trim();
    if (
      !iso ||
      chinaDay(Date.parse(iso)) !== dayPrefix ||
      o.refundStatus === "pending" ||
      o.refundStatus === "approved"
    )
      continue;
    sum += Math.round(orderShare(o) * 100);
  }
  return sum / 100;
};

const orderStatusesMatchingLabelKeyword = (keyword: string): BizOrderStatus[] => {
  if (!keyword.trim()) return [];
  const k = keyword.toLowerCase();
  return (Object.entries(STATUS_LABEL_MAP) as [OrderStatus, string][])
    .filter(([, lbl]) => lbl.toLowerCase().includes(k))
    .map(([s]) => toBizOrderStatus(s));
};

@Injectable()
export class OrderService {
  private readonly logger = new Logger(OrderService.name);

  constructor(
    private readonly productService: ProductService,
    private readonly prisma: PrismaService,
    private readonly wechatPayService: WechatPayService
  ) {}

  private fulfillmentFilter(status: OrderStatus): Prisma.BizOrderWhereInput {
    return { status: toBizOrderStatus(status), refundStatus: { not: BizRefundStatus.pending } };
  }

  /** 管理端：订单列表（全量） */
  public async listOrders(
    filters: ListFilters
  ): Promise<ApiEnvelope<{ items: Order[]; total: number }>> {
    const keywordRaw = normalizeKeyword(filters.keyword);
    const pageSize = Math.max(1, Math.min(100, Math.floor(filters.pageSize ?? 10)));
    const page = Math.max(1, Math.floor(filters.page ?? 1));

    const statusesFromChinese = orderStatusesMatchingLabelKeyword(keywordRaw);

    const policy = await settings(this.prisma);
    const whereParts: Prisma.BizOrderWhereInput[] = [];
    if (filters.queue === "unassigned")
      whereParts.push({
        status: "pendingTake",
        assignedWorkerId: null,
        needsChoice: false,
        refundStatus: { not: "pending" }
      });
    if (filters.queue === "disputes")
      whereParts.push({ status: "pendingDone", disputeReason: { not: null }, disputeResult: null });
    if (filters.queue === "waiting")
      whereParts.push({
        status: "pendingTake",
        refundStatus: { not: "pending" },
        waitSince: { lte: new Date(Date.now() - policy.staff * 60000) }
      });
    if (filters.queue === "refunds") whereParts.push({ refundStatus: "pending" });
    if (filters.queue === "complaints")
      whereParts.push({ complaint: { not: null }, resolution: null });
    if (filters.status) whereParts.push(this.fulfillmentFilter(filters.status));
    if (keywordRaw.length > 0) {
      whereParts.push({
        OR: [
          { gameId: { contains: keywordRaw } },
          { orderNo: { contains: keywordRaw } },
          { serviceTitle: { contains: keywordRaw } },
          ...(statusesFromChinese.length ? [{ status: { in: statusesFromChinese } }] : [])
        ]
      });
    }
    const where: Prisma.BizOrderWhereInput =
      whereParts.length === 0 ? {} : whereParts.length === 1 ? whereParts[0]! : { AND: whereParts };

    const [total, rows] = await this.prisma.$transaction([
      this.prisma.bizOrder.count({ where }),
      this.prisma.bizOrder.findMany({
        where,
        orderBy:
          filters.queue === "waiting" || filters.queue === "unassigned"
            ? [{ waitSince: "asc" }, { id: "asc" }]
            : [{ createdAt: "desc" }, { id: "desc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: { user: { select: { nickname: true, phone: true } } }
      })
    ]);

    return {
      code: 0,
      message: "ok",
      data: {
        items: rows.map((row) => ({
          staffAfter: policy.staff,
          ...mapRowToOrder(row),
          ...privateDetails(row),
          ...refundAdmin(row),
          dispatchLog: row.dispatchLog
        })),
        total
      }
    };
  }

  /** 管理端 / 调试：按 ID 取单 */
  public async getOrder(id: string): Promise<ApiEnvelope<Order>> {
    const row = await this.prisma.bizOrder.findUnique({
      where: { id },
      include: { user: { select: { nickname: true, phone: true } } }
    });
    if (!row) return { code: 404, message: "order not found", data: null };
    return {
      code: 0,
      message: "ok",
      data: {
        ...mapRowToOrder(row),
        ...privateDetails(row),
        ...refundAdmin(row),
        dispatchLog: row.dispatchLog
      }
    };
  }

  /** 小程序老板：确认结单（pendingDone → done），虚拟服务无实体收货环节 */
  public async confirmCloseOrderMini(
    userId: string,
    orderId: string,
    automatic = false
  ): Promise<ApiEnvelope<Order>> {
    const row = await this.prisma.bizOrder.findUnique({ where: { id: orderId } });
    if (!row) return { code: 404, message: "order not found", data: null };
    if (row.userId === userId && row.assignedWorkerId === userId) {
      return { code: 403, message: "下单人不能为自己提供服务，请联系客服处理", data: null };
    }
    if ((row.userId ?? "") !== userId) return { code: 403, message: "forbidden", data: null };
    if (row.refundStatus === "pending" || row.refundStatus === "approved")
      throw new ConflictException("退款中或已退款");
    if (
      automatic &&
      (!row.autoHours ||
        !row.submittedAt ||
        row.submittedAt.getTime() + row.autoHours * 3600000 > Date.now() ||
        row.complaint ||
        row.disputeReason ||
        !row.deliveryNote ||
        !row.proofCount ||
        !(await this.prisma.orderEvidence.count({ where: { orderId } })) ||
        (await this.prisma.workerCase.count({ where: { orderId, status: "pending" } })) ||
        (await this.prisma.serviceTicket.count({ where: { orderId, state: { not: "closed" } } })))
    )
      return { code: 409, message: "待人工处理", data: null };
    if (row.disputeReason && !row.disputeResult)
      return { code: 409, message: "验收异议处理中，暂停结算", data: null };
    if (toOrderStatus(row.status) !== "pendingDone") {
      return { code: 400, message: "当前订单状态不可结单", data: null };
    }

    const next = await this.transition(row, {
      ...(automatic ? { dispatchLog: logDispatch(row, "无争议超时自动验收") } : {}),
      status: BizOrderStatus.done,
      completedAt: new Date().toISOString(),
      updatedAt: new Date()
    });
    return { code: 0, message: "ok", data: mapRowToOrder(next) };
  }

  /** 打手工作台：汇总 + 待接单池（pendingTake 且已指派给本人） */
  public async getWorkerWorkbench(
    workerId: string,
    presenceMode: "online" | "rest" | "away"
  ): Promise<
    ApiEnvelope<{
      presence: "online" | "rest" | "away";
      summary: {
        todayIncome: number;
        incomeTrendPercent: number | null;
        completedOrdersToday: number;
        successRatePercent: number;
        pendingPoolCount: number;
        myProcessingCount: number;
      };
      pendingOrders: Order[];
    }>
  > {
    const pendingPoolRows = await this.prisma.bizOrder.findMany({
      where: {
        status: BizOrderStatus.pendingTake,
        // 退款申请处理中的订单暂不展示，避免打手开始执行
        refundStatus: { not: BizRefundStatus.pending },
        // 仅展示客服指派给本人、待开始执行的订单（不再有公共抢单池）
        assignedWorkerId: workerId
      },
      orderBy: [{ nudgedAt: "desc" }, { waitSince: "asc" }]
    });
    const policy = await settings(this.prisma);
    const quote = await this.workerQuote(workerId);
    const pendingPool = pendingPoolRows.map((row) => ({
      ...mapRowToOrder(row),
      earnings: quote(row),
      remind: policy.remind
    }));

    const today = chinaDay(Date.now()),
      yesterday = chinaDay(Date.now() - 86400000);
    const [summaryRows, recent] = await Promise.all([
      this.prisma.bizOrder.groupBy({
        by: ["status"],
        where: { assignedWorkerId: workerId },
        _count: { _all: true }
      }),
      this.prisma.bizOrder.findMany({
        where: {
          assignedWorkerId: workerId,
          status: "done",
          completedAt: { gte: new Date(yesterday + "T00:00:00+08:00").toISOString() }
        },
        select: {
          assignedWorkerId: true,
          status: true,
          completedAt: true,
          refundStatus: true,
          paidAmount: true,
          workerFeePct: true,
          discountFen: true
        }
      })
    ]);
    const totalFor = (status: BizOrderStatus) =>
      summaryRows.find((x) => x.status === status)?._count._all ?? 0;
    const workerMapped = recent.map((r) => ({
      ...r,
      assignedWorkerId: workerId,
      paidAmount: Number(r.paidAmount)
    }));
    const todayIncome = incomeSumForWorkerOnDay(workerMapped, workerId, today);
    const yesterdayIncome = incomeSumForWorkerOnDay(workerMapped, workerId, yesterday);

    let incomeTrendPercent: number | null = null;
    if (yesterdayIncome <= 0 && todayIncome > 0) incomeTrendPercent = 100;
    else if (yesterdayIncome > 0) {
      incomeTrendPercent =
        Math.round(((todayIncome - yesterdayIncome) / yesterdayIncome) * 1000) / 10;
    }

    const done = totalFor("done"),
      denom = done + totalFor("cancelled");
    const successRatePercent = denom ? Math.round((done / denom) * 1000) / 10 : 0;
    const completedOrdersToday = workerMapped.filter(
      (o) => o.completedAt && chinaDay(Date.parse(o.completedAt)) === today
    ).length;

    const myProcessingCount = totalFor("serving") + totalFor("pendingDone");

    return {
      code: 0,
      message: "ok",
      data: {
        presence: presenceMode,
        summary: {
          todayIncome,
          incomeTrendPercent,
          completedOrdersToday,
          successRatePercent,
          pendingPoolCount: pendingPool.length,
          myProcessingCount
        },
        pendingOrders: pendingPool
      }
    };
  }

  /** 打手：订单列表（仅本人接单后的订单） */
  public async listWorkerOrders(
    workerId: string,
    filters: WorkerListFilters
  ): Promise<ApiEnvelope<{ items: Order[]; total: number; counts: WorkerOrderTabCounts }>> {
    const bucket = filters.bucket ?? "all";
    const pageSize = Math.max(1, Math.min(100, Math.floor(filters.pageSize ?? 20)));
    const page = Math.max(1, Math.floor(filters.page ?? 1));

    const processing: BizOrderStatus[] = ["serving", "pendingDone"];
    const all: BizOrderStatus[] = [...processing, "done"];
    const query = this.prisma.bizOrder.groupBy({
      by: ["status"],
      where: { assignedWorkerId: workerId, status: { in: all } },
      _count: { _all: true }
    });
    const [groups, rows] = await this.prisma.$transaction([
      query,
      this.prisma.bizOrder.findMany({
        where: {
          assignedWorkerId: workerId,
          status: { in: bucket === "all" ? all : bucket === "processing" ? processing : ["done"] }
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (page - 1) * pageSize,
        take: pageSize
      })
    ]);
    const quote = await this.workerQuote(workerId);
    const counts = { all: 0, processing: 0, completed: 0 };
    for (const g of groups) {
      counts.all += g._count._all;
      counts[g.status === "done" ? "completed" : "processing"] += g._count._all;
    }
    return {
      code: 0,
      message: "ok",
      data: {
        items: rows.map((r) => ({ ...mapRowToOrder(r), earnings: quote(r) })),
        total: counts[bucket],
        counts
      }
    };
  }

  /** 打手：订单详情（仅受指派的本人可查看） */
  private async workerQuote(userId: string) {
    const [worker, { held }] = await Promise.all([
      this.prisma.workerAccount.findUniqueOrThrow({ where: { userId } }),
      deposits(this.prisma, userId)
    ]);
    return (row: BizOrder) => {
      const rate = row.workerFeePct ?? feePercent(worker.grade);
      return {
        ...split(row.paidAmount.times(100).toNumber() + row.discountFen, rate, held),
        rate,
        held
      };
    };
  }
  public async getWorkerOrder(
    workerId: string,
    orderId: string
  ): Promise<ApiEnvelope<Order & { workerStage: WorkerOrderStage }>> {
    const row = await this.prisma.bizOrder.findUnique({ where: { id: orderId } });
    if (!row) return { code: 404, message: "order not found", data: null };
    const found = mapRowToOrder(row);

    if (found.assignedWorkerId !== workerId) {
      return { code: 403, message: "forbidden", data: null };
    }

    const credit =
      row.status === "done"
        ? await this.prisma.workerCredit.findUnique({ where: { orderId } })
        : null;
    return {
      code: 0,
      message: "ok",
      data: {
        ...found,
        earnings: credit
          ? {
              gross: +credit.gross,
              fee: +credit.fee,
              net: +credit.net,
              deposit: +credit.deposit,
              held: 0,
              rate: credit.feePct
            }
          : (await this.workerQuote(workerId))(row),
        remind: (await settings(this.prisma)).remind,
        workerStage: deriveWorkerStage(found)
      }
    };
  }

  /** 打手：开始执行客服指派给本人的订单（pendingTake → serving） */
  public async startWorkerOrder(
    workerId: string,
    orderId: string,
    revision?: string
  ): Promise<ApiEnvelope<Order & { workerStage: WorkerOrderStage }>> {
    const row = await this.prisma.bizOrder.findUnique({ where: { id: orderId } });
    if (!row) return { code: 404, message: "order not found", data: null };
    if (row.userId === workerId && row.assignedWorkerId === workerId) {
      return { code: 403, message: "下单人不能为自己提供服务，请联系客服处理", data: null };
    }

    const order = mapRowToOrder(row);
    if (order.assignedWorkerId !== workerId) {
      return { code: 403, message: "该订单未指派给你", data: null };
    }
    if (order.status !== "pendingTake") {
      return { code: 400, message: "订单已变更，请刷新", data: null };
    }
    if (order.refundStatus === "pending") {
      return { code: 400, message: "订单退款处理中，暂不可开始", data: null };
    }

    if (revision !== undefined && revision !== row.updatedAt.toISOString())
      throw new ConflictException("请重新核对并确认最新规则");
    const nextRow = await this.transition(row, {
      status: BizOrderStatus.serving,
      acceptedAt: new Date(),
      startedAt: null,
      dispatchLog: logDispatch(row, workerId + " 确认接单"),
      updatedAt: new Date()
    });
    const next = mapRowToOrder(nextRow);

    return {
      code: 0,
      message: "ok",
      data: { ...next, workerStage: deriveWorkerStage(next) }
    };
  }

  async begin(uid: string, id: string, confirm: boolean, staff = false) {
    const row = await this.prisma.bizOrder.findUniqueOrThrow({ where: { id } });
    if (
      row.status !== "serving" ||
      row.startedAt ||
      row.refundStatus === "pending" ||
      !row.assignedWorkerId ||
      !row.acceptedAt ||
      (!staff && uid !== (confirm ? row.userId : row.assignedWorkerId)) ||
      confirm !== !!row.startRequestedAt
    )
      throw new ConflictException("当前不可开始，请刷新");
    const next = await this.transition(
      row,
      confirm
        ? {
            startedAt: new Date(),
            dispatchLog: logDispatch(row, (staff ? "后台 " : "老板 ") + uid + " 确认开工")
          }
        : { startRequestedAt: new Date() }
    );
    return { code: 0, message: "ok", data: mapRowToOrder(next) };
  }
  /** 打手：确认完成服务（serving → pendingDone，等待老板验收） */
  public async workerConfirmComplete(
    workerId: string,
    orderId: string,
    input?: Record<string, unknown>
  ): Promise<ApiEnvelope<Order & { workerStage: WorkerOrderStage }>> {
    const row = await this.prisma.bizOrder.findUnique({ where: { id: orderId } });
    if (!row) return { code: 404, message: "order not found", data: null };
    if (row.userId === workerId && row.assignedWorkerId === workerId) {
      return { code: 403, message: "下单人不能为自己提供服务，请联系客服处理", data: null };
    }

    const order = mapRowToOrder(row);
    if (order.assignedWorkerId !== workerId) return { code: 403, message: "forbidden", data: null };
    if ((row.changeRequest as { state?: string } | null)?.state === "pending")
      throw new ConflictException("请先处理服务变更");
    if (!row.startedAt || order.status !== "serving") {
      return { code: 400, message: "订单不在服务中", data: null };
    }

    if (row.pausedAt || row.pauseBy)
      return { code: 409, message: "请先恢复计时或处理暂停申请", data: null };
    const deliveryNote = clean(input?.note),
      images = input?.images;
    if (
      !deliveryNote ||
      deliveryNote.length > 500 ||
      !Array.isArray(images) ||
      images.length < 1 ||
      images.length > 3 ||
      images.some((v) => typeof v !== "string" || v.length > 7000000)
    )
      return { code: 400, message: "请填写完成说明并上传1～3张截图，每张不超过5MB", data: null };
    const files = new FilesService(this.prisma);
    const evidence = images.map((v, position) => {
      const buffer = Buffer.from(v, "base64");
      return { orderId, position, mime: files.imageType(buffer), content: new Uint8Array(buffer) };
    });
    const nextRow = await this.transition(
      row,
      {
        deliveryNote,
        submittedAt: new Date(),
        proofCount: images.length,
        status: BizOrderStatus.pendingDone,
        updatedAt: new Date()
      },
      evidence
    );
    const next = mapRowToOrder(nextRow);

    return {
      code: 0,
      message: "ok",
      data: { ...next, workerStage: deriveWorkerStage(next) }
    };
  }

  /** 小程序「我的」页：当前用户订单 Tab 聚合数量 */
  public async getMiniOrderSummary(userId: string) {
    const rows = await this.prisma.bizOrder.findMany({
      where: { userId },
      select: { status: true, refundStatus: true, buyerReadState: true }
    });
    const unread = rows.filter(isBuyerUnread);
    return {
      orderCounts: this.buildMiniTabCounts(rows),
      unreadOrderCounts: this.buildMiniTabCounts(unread)
    };
  }

  public async markOrdersRead(userId: string, items: unknown) {
    if (!Array.isArray(items) || !items.length || items.length > 100)
      return { code: 400, message: "无效的订单列表", data: null };
    const filters: Prisma.Sql[] = [];
    for (const item of items) {
      const id = item?.id;
      const state = item?.state;
      if (
        typeof id !== "string" ||
        !id ||
        id.length > 191 ||
        typeof state !== "string" ||
        !/^(pending|approved|(pendingPay|pendingTake|serving|pendingDone):(none|rejected))$/.test(
          state
        )
      )
        return { code: 400, message: "无效的订单状态", data: null };
      const [status, refund] = state.split(":");
      filters.push(
        refund
          ? Prisma.sql`(id = ${id} AND status = ${status} AND refundStatus = ${refund})`
          : Prisma.sql`(id = ${id} AND refundStatus = ${status})`
      );
    }
    // 仅写已读标记，避免更新履约并发控制用的 updatedAt。
    await this.prisma.$executeRaw`UPDATE biz_orders
      SET buyerReadState = IF(refundStatus IN ('pending','approved'),refundStatus,CONCAT(status, ':', refundStatus))
      WHERE userId = ${userId} AND (${Prisma.join(filters, " OR ")})`;
    return { code: 0, message: "ok", data: null };
  }

  /** 小程序：当前用户订单列表 + Tab 数量 */
  public async listMiniOrders(
    userId: string,
    filters: MiniListFilters
  ): Promise<ApiEnvelope<{ items: Order[]; total: number; counts: MiniOrderTabCounts }>> {
    const keywordRaw = normalizeKeyword(filters.keyword);
    const pageSize = Math.max(1, Math.min(100, Math.floor(filters.pageSize ?? 20)));
    const page = Math.max(1, Math.floor(filters.page ?? 1));

    const countRows = await this.prisma.bizOrder.findMany({
      where: { userId },
      select: { status: true, refundStatus: true }
    });
    const counts = this.buildMiniTabCounts(
      countRows.map((r) => ({
        status: toOrderStatus(r.status),
        refundStatus: toRefundStatus(r.refundStatus)
      }))
    );

    const statusesFromChinese = orderStatusesMatchingLabelKeyword(keywordRaw);

    const listWhereBase: Prisma.BizOrderWhereInput = {
      userId,
      ...(filters.status ? this.fulfillmentFilter(filters.status) : {})
    };

    const listWhere: Prisma.BizOrderWhereInput =
      keywordRaw.length > 0
        ? ({
            AND: [
              listWhereBase,
              {
                OR: [
                  { orderNo: { contains: keywordRaw } },
                  { serviceTitle: { contains: keywordRaw } },
                  ...(statusesFromChinese.length ? [{ status: { in: statusesFromChinese } }] : [])
                ]
              }
            ]
          } satisfies Prisma.BizOrderWhereInput)
        : listWhereBase;

    const [filteredTotal, pageRows] = await this.prisma.$transaction([
      this.prisma.bizOrder.count({ where: listWhere }),
      this.prisma.bizOrder.findMany({
        where: listWhere,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (page - 1) * pageSize,
        take: pageSize
      })
    ]);

    return {
      code: 0,
      message: "ok",
      data: {
        items: pageRows.map((row) => ({
          ...mapRowToOrder(row),
          unread: isBuyerUnread(row),
          rating: row.rating
        })),
        total: filteredTotal,
        counts
      }
    };
  }

  /** 小程序：创建订单（待付款） */
  async changeDispatch(userId: string, id: string, input: Record<string, unknown>) {
    const row = await this.prisma.bizOrder.findUnique({ where: { id } });
    if (
      !row ||
      row.userId !== userId ||
      row.status !== "pendingTake" ||
      row.updatedAt.toISOString() !== input?.revision ||
      (!row.needsChoice && waitSeconds(row) < (await settings(this.prisma)).replace * 60)
    )
      return { code: 409, message: "订单状态已变化或未到重选时间，请刷新", data: null };
    const manual = input.mode === "manual";
    const selected = clean(input.workerId);
    if (!manual && (!selected || input.mode !== "choose"))
      return { code: 400, message: "请选择打手", data: null };
    const [worker] = manual
      ? []
      : await this.prisma.$queryRaw<{ userId: string; name: string }[]>(
          this.availableWorkers(userId, row.productId ?? "", selected, "", row)
        );
    if (!manual && (!worker || worker.userId === row.assignedWorkerId))
      return { code: 409, message: "请选择其他可接单打手", data: null };
    const next = await this.transition(row, {
      assignedWorkerId: worker?.userId ?? null,
      workerName: worker?.name ?? "",
      assignedAt: manual ? "" : formatCreatedAtFromDate(new Date()),
      needsChoice: false,
      allowReplacement: manual,
      waitSince: new Date(),
      buyerReadState: null,
      dispatchLog: logDispatch(row, manual ? "老板主动转客服派单" : "老板重选 " + worker?.name)
    });
    return { code: 0, message: "ok", data: mapRowToOrder(next) };
  }

  async dispute(userId: string, id: string, reason: unknown) {
    const text = clean(reason);
    const row = await this.prisma.bizOrder.findUnique({ where: { id } });
    if (
      !row ||
      row.userId !== userId ||
      row.status !== "pendingDone" ||
      row.disputeReason ||
      !text ||
      text.length > 500
    )
      return { code: 400, message: "请检查验收状态和异议说明", data: null };
    const next = await this.transition(row, {
      disputeReason: text,
      disputedAt: new Date(),
      dispatchLog: logDispatch(row, "老板提出验收异议，暂停结算")
    });
    return { code: 0, message: "ok", data: mapRowToOrder(next) };
  }
  async settleDispute(id: string, result: unknown) {
    const text = clean(result);
    const row = await this.prisma.bizOrder.findUnique({ where: { id } });
    if (
      !row ||
      row.status !== "pendingDone" ||
      !row.disputeReason ||
      row.disputeResult ||
      !text ||
      text.length > 500
    )
      return { code: 409, message: "请检查异议状态和处理结果", data: null };
    await this.transition(row, {
      disputeResult: text,
      buyerReadState: null,
      dispatchLog: logDispatch(row, "客服已处理，等待老板验收")
    });
    return this.getOrder(id);
  }
  async evidence(id: string, index: string, viewer: string | null) {
    if (!/^[0-2]$/.test(index)) return { code: 400, message: "凭证序号错误", data: null };
    const image = await this.prisma.orderEvidence.findFirst({
      where: {
        orderId: id,
        position: Number(index),
        ...(viewer === null ? {} : { order: { userId: viewer } })
      }
    });
    if (!image) return { code: 404, message: "凭证不存在", data: null };
    return {
      code: 0,
      message: "ok",
      data: "data:" + image.mime + ";base64," + Buffer.from(image.content).toString("base64")
    };
  }
  async gameAccount(userId: string, productId: string, input?: Record<string, unknown>) {
    const product = await this.prisma.product.findUnique({
      where: { id: productId },
      select: { category: { select: { gameName: true, gamePlatform: true } } }
    });
    if (!product) return { code: 404, message: "未找到商品", data: null };
    const key = { userId, ...product.category };
    const where = { userId_gameName_gamePlatform: key };
    if (input?.remove === true) {
      await this.prisma.gameAccount.deleteMany({ where: key });
      return { code: 0, message: "ok", data: null };
    }
    if (input) {
      const gameId = clean(input.gameId),
        region = clean(input.region);
      if (!gameId || !region || gameId.length > 64 || region.length > 64)
        return { code: 400, message: "请填写游戏 ID 和区服", data: null };
      await this.prisma.gameAccount.upsert({
        where,
        create: { ...key, gameId, region },
        update: { gameId, region }
      });
    }
    return {
      code: 0,
      message: "ok",
      data: await this.prisma.gameAccount.findUnique({
        where,
        select: { gameId: true, region: true }
      })
    };
  }
  private availableWorkers(
    buyer: string,
    productId: string,
    workerId?: string,
    after = "",
    order?: BizOrder,
    when = order?.appointment
  ) {
    const local = new Date(+(when || new Date()) + 28800000);
    return Prisma.sql`SELECT w.userId,w.id, w.grade, COALESCE(p.workerNickname, CONCAT('认证打手 · ',COALESCE(CONCAT('DS',10000+p.serial),RIGHT(w.id,6)))) AS name, p.workerAvatar AS avatarUrl,p.bio,p.serial
FROM WorkerAccount w JOIN User u ON u.id=w.userId LEFT JOIN WorkerPublicProfile p ON p.workerId=w.id
JOIN WorkerCapability c ON c.workerId=w.id AND c.productId=${productId}
${order ? Prisma.sql`AND c.gameName=${order.gameName} AND c.gamePlatform=${order.gamePlatform}` : Prisma.sql`JOIN Product pr ON pr.id=c.productId JOIN ProductCategory cat ON cat.id=pr.categoryId AND cat.gameName=c.gameName AND cat.gamePlatform=c.gamePlatform`}
WHERE w.joinStatus='approved' AND w.status='active' AND w.exitState='' AND w.presenceMode='online'
AND (w.shift IS NULL OR (
 COALESCE(w.shift->>'$.leave','false')='false' AND COALESCE(w.shift->>'$.finish','false')='false'
 AND (${when ? 1 : 0}=0 OR COALESCE(w.shift->>'$.noBooking','false')='false')
 AND (JSON_LENGTH(w.shift,'$.products')=0 OR JSON_CONTAINS(w.shift,JSON_QUOTE(${productId}),'$.products'))
 AND (JSON_LENGTH(w.shift,'$.days')=0 OR JSON_CONTAINS(w.shift,CAST(${local.getUTCDay()} AS JSON),'$.days'))
 AND ${local.getUTCHours()}>=CAST(w.shift->>'$.start' AS UNSIGNED) AND ${local.getUTCHours()}<CAST(w.shift->>'$.end' AS UNSIGNED)))
AND u.id <> ${buyer} AND w.id > ${after}
${workerId ? Prisma.sql`AND w.id = ${workerId}` : Prisma.empty}
ORDER BY w.id LIMIT 21`;
  }

  async listAvailableWorkers(buyer: string, productId: string, after = "") {
    const rows = await this.prisma.$queryRaw<
      {
        userId: string;
        serial: number | null;
        bio: string | null;
        id: string;
        grade: string;
        name: string;
        avatarUrl: string | null;
      }[]
    >(this.availableWorkers(buyer, productId, undefined, after));
    const page = rows.slice(0, 20);
    const stats = await this.prisma.bizOrder.groupBy({
      by: ["assignedWorkerId"],
      where: {
        assignedWorkerId: { in: page.map((w) => w.userId) },
        status: "done",
        refundStatus: { in: ["none", "rejected"] }
      },
      _count: { _all: true, rating: true },
      _avg: { rating: true }
    });
    const state = await activity(
      this.prisma,
      page.map((w) => w.userId)
    );
    const byWorker = new Map(stats.map((s) => [s.assignedWorkerId, s]));
    return {
      code: 0,
      message: "ok",
      data: {
        items: page.map(({ id, userId, name, grade, avatarUrl, bio, serial }) => {
          const s = byWorker.get(userId);
          return {
            id,
            name,
            grade,
            avatarUrl,
            bio,
            ...state(userId),
            workerCode: serial ? workerCode(serial) : "",
            completed: s?._count._all ?? 0,
            rating: s?._avg.rating ?? null,
            reviews: s?._count.rating ?? 0
          };
        }),
        hasMore: rows.length > 20
      }
    };
  }

  private async dispatchSelection(db: Prisma.TransactionClient, row: BizOrder) {
    if (!row.preferredWorkerId || !row.userId) return {};
    // 在支付事务内重新核验并锁住打手状态，避免按过期的下单快照派单。
    const [worker] = await db.$queryRaw<{ userId: string }[]>(
      Prisma.sql`${this.availableWorkers(row.userId, row.productId ?? "", row.preferredWorkerId, "", row)} FOR UPDATE`
    );
    if (!worker)
      return {
        needsChoice: !row.allowReplacement,
        dispatchLog: logDispatch(
          row,
          row.allowReplacement ? "自选打手不可接单，转客服派单" : "自选打手不可接单，等待老板选择"
        )
      };
    return {
      assignedWorkerId: worker.userId,
      workerName: row.preferredWorkerName || "认证打手",
      assignedAt: formatCreatedAtFromDate(new Date()),
      dispatchLog: logDispatch(row, "老板自选，支付后指派给 " + worker.userId)
    };
  }
  officialSalesEnabled() {
    return paymentEnabled() && this.wechatPayService.officialReady();
  }
  async quoteWorker(productId: string, id: string) {
    const [worker] = await this.prisma.$queryRaw<{ name: string }[]>(
      this.availableWorkers("", productId, id)
    );
    if (!worker) throw new ConflictException("该打手暂不可选");
    return worker.name;
  }
  public async createMiniOrder(
    userId: string,
    input: Record<string, unknown>,
    official = false,
    quote?: DeskQuote
  ): Promise<ApiEnvelope<Order>> {
    if (
      official &&
      quote?.channel !== "code" &&
      (!paymentEnabled() || !this.wechatPayService.officialReady())
    )
      return { code: 403, message: "服务号收款暂未开放", data: null };
    const hours = input?.autoHours ? (await workerPolicy(this.prisma)).hours : 0;
    if (input?.autoHours && input.autoHours !== hours)
      throw new ConflictException("验收期限已变化，请刷新");
    const trimmedId = clean(input?.productId),
      gameId = clean(input?.gameId),
      region = clean(input?.region),
      note = clean(input?.note);
    if (
      !gameId ||
      !region ||
      gameId.length > 64 ||
      region.length > 64 ||
      note.length > 300 ||
      input.accepted !== true
    )
      return { code: 400, message: "请填写游戏ID、区服并确认服务规则", data: null };
    if (!trimmedId) return { code: 400, message: "productId is required", data: null };

    if (input.quantity !== undefined && input.quantity !== 1)
      return { code: 400, message: "每次只能购买一份服务", data: null };
    const appointment = input.appointment ? new Date(clean(input.appointment)) : null;
    const couponId = clean(input.couponId);
    if (
      appointment &&
      (!Number.isFinite(appointment.getTime()) ||
        appointment.getTime() < Date.now() + 300000 ||
        appointment.getTime() > Date.now() + 30 * 86400000)
    )
      return { code: 400, message: "预约时间须在5分钟至30天内", data: null };
    const choice = clean(input.preferredWorkerId);
    if (
      input.preferredWorkerId != null &&
      (!choice || choice.length > 191 || typeof input.preferredWorkerId !== "string")
    )
      return { code: 400, message: "请选择有效打手", data: null };
    const requestId = clean(input.requestId);
    if (requestId && !/^[a-zA-Z0-9_-]{8,80}$/.test(requestId))
      return { code: 400, message: "下单标识无效", data: null };
    const orderId =
      "o-" +
      (requestId
        ? createHash("sha256")
            .update(JSON.stringify([userId, requestId]))
            .digest("hex")
            .slice(0, 28)
        : randomBytes(8).toString("hex"));
    const existing = async () => {
      const old = await this.prisma.bizOrder.findUnique({ where: { id: orderId } });
      if (!old) return null;
      if (
        old.userId !== userId ||
        (old.payAppId || null) !== (official ? officialApp() : null) ||
        old.autoHours !== hours ||
        old.productId !== trimmedId ||
        old.gameId !== gameId ||
        old.region !== region ||
        old.note !== note ||
        old.appointment?.getTime() !== appointment?.getTime() ||
        (old.status === "pendingPay" &&
          old.allowReplacement !== (!choice || input.allowReplacement === true)) ||
        (old.preferredWorkerId ?? "") !== choice ||
        (old.couponId ?? "") !== couponId ||
        Math.round(Number(old.amount) * 100) + old.discountFen !==
          Math.round(Number(input.price) * 100) ||
        old.rules !== input.rules
      )
        throw new ConflictException("此次提交已创建订单，请在我的订单中查看");
      return { code: 0 as const, message: "ok", data: mapRowToOrder(old) };
    };
    // 正常路径直接依靠主键唯一约束；重复提交在 P2002 分支核对原始订单。
    const productEnvelope = await this.productService.getProduct(trimmedId);
    if (productEnvelope.code !== 0 || !productEnvelope.data) {
      const previous = requestId && (await existing());
      if (previous) return previous;
      return { code: productEnvelope.code, message: productEnvelope.message, data: null };
    }
    const product = productEnvelope.data;
    if (
      !Number.isFinite(product.price) ||
      product.price <= 0 ||
      product.categoryDisabled ||
      product.soldOut ||
      product.status !== "enabled" ||
      product.price !== input.price ||
      product.rules !== input.rules
    ) {
      // 重试时商品可能已变价或售罄，原请求仍应拿到相同订单。
      const previous = requestId && (await existing());
      if (previous) return previous;
      return { code: 400, message: "商品已售罄或信息变更，请刷新确认", data: null };
    }

    const packageTag = product.badges[0] ?? product.categoryName ?? "套餐";
    const titleAccent = product.titleAccent.trim();
    const serviceTitle = titleAccent.length > 0 ? `${product.name} ${titleAccent}` : product.name;
    const lines = product.descriptionLines ?? [];
    const deliveriesPayload = lines.slice(0, 12).map((text, index) => ({
      id: `d-${index}`,
      text,
      done: false
    }));

    try {
      const [selected] = choice
        ? await this.prisma.$queryRaw<{ id: string; name: string }[]>(
            this.availableWorkers(userId, trimmedId, choice, "", undefined, appointment)
          )
        : [];
      if (choice && !selected && requestId) {
        const previous = await existing();
        if (previous) return previous;
      }
      if (choice && !selected)
        return { code: 400, message: "该打手暂不可选，请重选或交给客服派单", data: null };
      const data: Prisma.BizOrderUncheckedCreateInput = {
        id: orderId,
        payAppId: official ? officialApp() : null,
        allowReplacement: !choice || input.allowReplacement === true,
        preferredWorkerId: selected?.id,
        preferredWorkerName: selected?.name,
        gameId,
        region,
        appointment,
        note,
        autoHours: hours,
        rules: product.rules,
        specSnapshot: product.serviceSpecs ?? {},
        durationMin: Number(product.serviceSpecs?.["计时分钟"] || 0),
        orderNo: createOrderNo(),
        status: BizOrderStatus.pendingPay,
        packageTag,
        serviceTitle,
        gamePlatform: product.gamePlatform,
        gameName: product.gameName,
        categoryName: product.categoryName,
        amount: product.price,
        quantityText: "× 1 套服务",
        coverImage: product.imageUrl?.trim() || "",
        payMethod: "待支付",
        paidAmount: 0,
        deliveries: deliveriesPayload as unknown as Prisma.InputJsonValue,
        createdBy: userId,
        userId,
        productId: product.id,
        refundStatus: BizRefundStatus.none,
        assignedWorkerId: null,
        assignedAt: "",
        completedAt: "",
        wxTransactionId: null
      };
      if (couponId && requestId) {
        const previous = await existing();
        if (previous) return previous;
      }
      if (quote) {
        // 一份报价只能原子绑定一次。折扣取自后台已审批快照，客户端没有定价权。
        const booked = await this.prisma.$transaction(async (tx) => {
          const claim = await tx.deskQuote.updateMany({
            where: {
              id: quote.id,
              state: "ready",
              buyer: null,
              orderId: null,
              expiresAt: { gt: new Date() }
            },
            data: { state: "claimed", buyer: userId }
          });
          if (!claim.count) throw new ConflictException("链接已使用或已过期，请查看我的订单");
          await tx.$queryRaw(
            Prisma.sql`SELECT p.id FROM Product p JOIN ProductCategory c ON p.categoryId=c.id WHERE p.id=${trimmedId} FOR UPDATE`
          );
          const fresh = await tx.product.findUniqueOrThrow({
            where: { id: trimmedId },
            include: { category: true }
          });
          const current = mapRowToProduct(fresh);
          if (
            current.categoryDisabled ||
            current.soldOut ||
            current.status !== "enabled" ||
            current.rules !== quote.rules ||
            current.price !== quote.priceFen / 100 ||
            [current.name, current.titleAccent].filter(Boolean).join(" ") !== quote.title ||
            (quote.discountFen > 0 && !quote.reviewer) ||
            quote.workerName !== (selected?.name ?? null)
          )
            throw new ConflictException("报价或打手已变化，请联系重新开单");
          const codePayment = quote.channel === "code";
          const order = await tx.bizOrder.create({
            data: {
              ...data,
              codePayment,
              payMethod: codePayment ? "公司收款码待核销" : "待支付",
              amount: (quote.priceFen - quote.discountFen) / 100,
              discountFen: quote.discountFen,
              note: [quote.note, note].filter(Boolean).join(" / ").slice(0, 300)
            }
          });
          await tx.deskQuote.update({ where: { id: quote.id }, data: { orderId: order.id } });
          await tx.deskLog.create({
            data: {
              actor: quote.actor,
              orderId: order.id,
              kind: "开单",
              text: quote.source + " · " + quote.title
            }
          });
          return order;
        });
        return { code: 0, message: "ok", data: mapRowToOrder(booked) };
      }
      const row = couponId
        ? await this.prisma.$transaction(async (db) => {
            const discountFen = await reserve(
              db,
              userId,
              orderId,
              couponId,
              product.price,
              input.discountFen
            );
            return db.bizOrder.create({
              data: {
                ...data,
                couponId,
                discountFen,
                amount: (Math.round(product.price * 100) - discountFen) / 100
              }
            });
          })
        : await this.prisma.bizOrder.create({ data });

      return { code: 0, message: "ok", data: mapRowToOrder(row) };
    } catch (error) {
      if (requestId && (error as { code?: string }).code === "P2002") {
        const previous = await existing();
        if (previous) return previous;
      }
      throw error;
    }
  }

  /** 小程序：订单详情（归属校验） */
  public async getMiniOrder(userId: string, orderId: string): Promise<ApiEnvelope<Order>> {
    const row = await this.prisma.bizOrder.findUnique({ where: { id: orderId } });
    if (!row) return { code: 404, message: "order not found", data: null };
    if ((row.userId ?? "") !== userId) return { code: 403, message: "forbidden", data: null };
    return { code: 0, message: "ok", data: { ...mapRowToOrder(row), ...privateDetails(row) } };
  }

  /** 小程序：申请退款（写入退款状态） */
  public async requestRefundMini(
    userId: string,
    orderId: string,
    reason?: unknown
  ): Promise<ApiEnvelope<{ success: true }>> {
    const row = await this.prisma.bizOrder.findUnique({ where: { id: orderId } });
    if (!row) return { code: 404, message: "order not found", data: null };
    if ((row.userId ?? "") !== userId) return { code: 403, message: "forbidden", data: null };

    const found = mapRowToOrder(row);
    if (found.refundStatus === "pending") {
      return { code: 400, message: "退款申请处理中", data: null };
    }
    if (found.refundStatus === "approved") {
      return { code: 400, message: "订单已退款", data: null };
    }
    if (found.status === "cancelled") {
      return { code: 400, message: "订单已取消", data: null };
    }
    if (found.paidAmount <= 0) {
      return { code: 400, message: "订单尚未支付或无可退款金额", data: null };
    }

    await this.transition(row, {
      refundReason: clean(reason).slice(0, 300) || "用户申请退款",
      refundStatus: BizRefundStatus.pending,
      buyerReadState: null
    });

    return { code: 0, message: "ok", data: { success: true } };
  }

  // 先持久化退款意图；超时或重启后先查原单，不为同一笔全额退款生成新单号。
  private refundTimer?: ReturnType<typeof setInterval>;
  private scanning = false;
  onModuleInit() {
    if (process.env.NODE_ENV !== "production" || process.env.REFUND_POLLING === "off") return;
    this.refundTimer = setInterval(() => void this.pollRefunds(), 30000);
    this.refundTimer.unref();
  }
  onModuleDestroy() {
    clearInterval(this.refundTimer);
  }
  async pollRefunds() {
    if (this.scanning) return;
    this.scanning = true;
    try {
      const now = new Date();
      const rows = await this.prisma.bizOrder.findMany({
        where: {
          refundStatus: "pending",
          refundNo: { not: null },
          refundNextAt: { lte: now },
          OR: [{ refundLeaseUntil: null }, { refundLeaseUntil: { lte: now } }]
        },
        orderBy: { refundNextAt: "asc" },
        take: 20,
        select: { id: true }
      });
      for (const row of rows) {
        try {
          await this.approveRefundAdmin(row.id, "auto");
        } catch {
          this.logger.error("退款任务执行失败 " + row.id);
        }
      }
    } catch {
      this.logger.error("退款任务扫描失败");
    } finally {
      this.scanning = false;
    }
  }

  public async approveRefundAdmin(
    orderId: string,
    action: RefundAction = "approve",
    operator?: string
  ): Promise<ApiEnvelope<Order>> {
    const row = await this.prisma.bizOrder.findUnique({ where: { id: orderId } });
    const conflict = (message: string) => ({ code: 409, message, data: null });
    if (!row || row.refundStatus !== "pending") return conflict("无待处理退款");
    if (row.paidAmount.lte(0) || !row.paidAmount.eq(row.amount))
      return conflict("请人工核对退款金额");
    if (
      action === "approve" &&
      row.startedAt &&
      !(row.assessment as { reason?: string } | null)?.reason
    )
      return conflict("请先核实服务约定、证据及退款责任");
    if (action === "approve" ? !!row.refundNo : !row.refundNo)
      return conflict("退款状态已变更，请刷新后核对");
    if (
      action === "retry" &&
      (row.refundProviderId ||
        !["insufficient", "missing", "unknown"].includes(row.refundPhase ?? ""))
    )
      return conflict("请先查询原退款单");
    const now = new Date();
    if (action === "auto" && (!row.refundNextAt || row.refundNextAt > now))
      return conflict("尚未到重试时间");
    const no =
      row.refundNo ?? "rf-" + createHash("sha256").update(row.id).digest("hex").slice(0, 32);
    const lease = randomBytes(16).toString("hex");
    const until = new Date(now.getTime() + 120000);
    // 先登记原单号和崩溃恢复时间，再离开数据库调用微信。多实例和人工操作共用租约。
    const claim = await this.prisma.bizOrder.updateMany({
      where: {
        id: orderId,
        updatedAt: row.updatedAt,
        refundStatus: "pending",
        refundNo: row.refundNo,
        refundLease: row.refundLease,
        OR: [{ refundLeaseUntil: null }, { refundLeaseUntil: { lte: now } }]
      },
      data: {
        refundLease: lease,
        ...(action === "approve" ? { refundBy: operator } : {}),
        refundLeaseUntil: until,
        refundNo: no,
        ...(action === "query"
          ? {}
          : { refundNextAt: until, refundPhase: row.refundPhase ?? "unknown" })
      }
    });
    if (!claim.count) return conflict("退款操作正在进行，请刷新");
    const result = await runRefund(this.wechatPayService, row, no, action);
    if (result.phase === "success") {
      await this.finishRefund(row.id, no, result.refundId);
    } else {
      const retries =
        action === "auto" ? row.refundRetries + 1 : action === "query" ? row.refundRetries : 0;
      const delay =
        result.phase === "processing" ? Math.min(30, 2 ** Math.min(retries, 5)) : result.minutes;
      let next = delay ? new Date(Date.now() + delay * 60000) : null;
      if (action === "query" && (result.phase === "insufficient" || result.phase === "unknown"))
        next = row.refundNextAt;
      if (retries >= 6 && result.phase !== "processing") next = null;
      if (result.error) this.logger.warn("退款 " + row.id + " " + no + " " + result.error);
      await this.prisma.bizOrder.updateMany({
        where: { id: orderId, refundStatus: "pending", refundLease: lease },
        data: {
          refundPhase: result.phase,
          refundError: result.error ?? null,
          refundRetries: retries,
          refundNextAt: next,
          refundProviderId: result.refundId ?? row.refundProviderId,
          refundLease: null,
          refundLeaseUntil: null
        }
      });
    }
    return this.getOrder(orderId);
  }

  private async finishRefund(id: string, refundNo: string, refundProviderId: string) {
    const order = await this.prisma.bizOrder.findUnique({ where: { id } });
    await this.prisma.$transaction(async (db) => {
      if (!order || order.refundStatus !== "pending" || order.refundNo !== refundNo) return;
      if (order.assignedWorkerId && order.status === "done")
        await changeRefund(db, order.assignedWorkerId, id, "reversed");
      const result = await db.bizOrder.updateMany({
        where: {
          id,
          refundNo,
          refundStatus: "pending",
          OR: [{ refundProviderId: null }, { refundProviderId }]
        },
        data: {
          refundStatus: "approved",
          refundPhase: null,
          refundLease: null,
          refundLeaseUntil: null,
          refundNextAt: null,
          refundError: null,
          status: "cancelled",
          refundedAt: new Date(),
          refundProviderId
        }
      });
      if (!result.count) throw new ConflictException("退款状态已变更");
      await reverseClub(db, order);
      await notify(db, order, "退款已完成", "refund");
    });
  }

  public async applyRefundNotice(info: Record<string, unknown>) {
    if (
      info.refund_status !== "SUCCESS" ||
      !process.env.WECHAT_PAY_MCH_ID ||
      info.mchid !== process.env.WECHAT_PAY_MCH_ID ||
      typeof info.out_trade_no !== "string" ||
      typeof info.refund_id !== "string" ||
      !info.refund_id
    )
      return false;
    const row =
      (await this.prisma.bizOrder.findUnique({ where: { id: info.out_trade_no } })) ??
      (await this.prisma.bizOrder.findFirst({ where: { merchantTradeNo: info.out_trade_no } }));
    if (
      !row ||
      (row.merchantTradeNo || row.id) !== info.out_trade_no ||
      !row.refundNo ||
      row.refundNo !== info.out_refund_no ||
      (row.refundProviderId && row.refundProviderId !== info.refund_id) ||
      row.wxTransactionId !== info.transaction_id ||
      !matchesRefundAmount(row, info)
    )
      return false;
    await this.finishRefund(row.id, row.refundNo, info.refund_id);
    return true;
  }

  /**
   * 管理端：驳回退款申请（refundStatus pending → rejected），订单回到原有流程。
   */
  public async rejectRefundAdmin(
    orderId: string,
    requireAssessment = false,
    operator?: string
  ): Promise<ApiEnvelope<Order>> {
    const row = await this.prisma.bizOrder.findUnique({ where: { id: orderId } });
    if (!row) return { code: 404, message: "order not found", data: null };
    const found = mapRowToOrder(row);
    if (requireAssessment && row.startedAt && !row.assessment)
      throw new ConflictException("请先核实退款责任并记录依据");
    if (found.refundStatus !== "pending") {
      return { code: 400, message: "该订单没有待处理的退款申请", data: null };
    }

    const rejected = await this.prisma.$transaction(async (db) => {
      if (row.status === "done" && row.assignedWorkerId)
        await changeRefund(db, row.assignedWorkerId, orderId, "valid");
      const change = await db.bizOrder.updateMany({
        where: { id: orderId, updatedAt: row.updatedAt, refundStatus: "pending", refundNo: null },
        data: {
          refundStatus: "rejected",
          refundBy: operator,
          buyerReadState: null,
          ...(row.pauseBy === "refund" && row.pausedAt
            ? {
                pausedAt: null,
                pauseBy: null,
                pauseReason: null,
                pausedMs: Math.min(
                  2147483647,
                  row.pausedMs + Math.max(0, Date.now() - +row.pausedAt)
                )
              }
            : {})
        }
      });
      if (!change.count) throw new ConflictException("退款状态已变更");
      await notify(db, row, "退款申请已驳回", "refund");
      return change;
    });
    if (!rejected.count) return { code: 409, message: "已发起退款，不能驳回", data: null };
    return this.getOrder(orderId);
  }

  /**
   * 管理端：取消未支付订单（仅 pendingPay 状态可取消）。
   */
  public async cancelOrderAdmin(orderId: string): Promise<ApiEnvelope<Order>> {
    const row = await this.prisma.bizOrder.findUnique({ where: { id: orderId } });
    if (!row) return { code: 404, message: "order not found", data: null };
    const found = mapRowToOrder(row);

    if (row.codePayment && row.reportedTx) throw new ConflictException("已有付款申报，请先核实");
    if (found.status !== "pendingPay") {
      return { code: 400, message: "仅待付款订单可取消", data: null };
    }

    const nextRow = await this.transition(row, {
      status: BizOrderStatus.cancelled
    });
    return { code: 0, message: "ok", data: mapRowToOrder(nextRow) };
  }

  /** 比对读取时的版本、状态和接单人，避免并发派单或退款覆盖履约进度。 */
  private async transition(
    row: BizOrder,
    data: Partial<
      Pick<
        BizOrder,
        | "status"
        | "completedAt"
        | "updatedAt"
        | "dispatchBy"
        | "dispatchLog"
        | "refundStatus"
        | "buyerReadState"
        | "assignedWorkerId"
        | "assignedAt"
        | "workerName"
        | "acceptedAt"
        | "startRequestedAt"
        | "refundReason"
        | "startedAt"
        | "submittedAt"
        | "disputeReason"
        | "disputedAt"
        | "disputeResult"
        | "deliveryNote"
        | "proofCount"
        | "waitSince"
        | "needsChoice"
        | "allowReplacement"
      >
    >,
    evidence?: Prisma.OrderEvidenceCreateManyInput[],
    declined = false
  ): Promise<BizOrder> {
    if (row.refundStatus === "pending" || row.refundStatus === "approved")
      throw new ConflictException("退款处理中或已退款");
    // 一条带版本条件的 UPDATE 原子完成核对和写入。同毫秒也必须推进版本，避免旧请求覆盖新状态。
    const apply = async (db: Prisma.TransactionClient) => {
      const workerId =
        data.assignedWorkerId === undefined ? row.assignedWorkerId : data.assignedWorkerId;
      let snapshot: Partial<Pick<BizOrder, "workerGrade" | "workerFeePct">> = {};
      if (workerId && (data.assignedWorkerId || data.status === "serving")) {
        const [eligible] = await db.$queryRaw<
          { id: string; shift: Prisma.JsonValue }[]
        >`SELECT w.id,w.shift FROM WorkerAccount w JOIN WorkerCapability c ON c.workerId=w.id WHERE w.userId=${workerId} AND w.status='active' AND w.exitState='' AND w.joinStatus='approved' AND c.productId=${row.productId} AND c.gameName=${row.gameName} AND c.gamePlatform=${row.gamePlatform} FOR UPDATE`;
        if (
          !eligible ||
          (data.assignedWorkerId && !canReceive(eligible.shift, row.productId, row.appointment))
        )
          throw new ConflictException("打手未授权该商品，请联系客户服务");
      }
      if (data.status === "serving" && workerId) {
        const worker = await lockWorker(db, workerId);
        if (worker.status !== "active" || worker.joinStatus !== "approved")
          throw new ConflictException("打手账号不可用");
        snapshot = { workerGrade: worker.grade, workerFeePct: feePercent(worker.grade) };
      } else if (data.status === "done") {
        snapshot = await creditOrder(db, row);
      } else if (data.assignedWorkerId !== undefined) {
        snapshot = { workerGrade: null, workerFeePct: null };
      }
      if (data.refundStatus === "pending" && row.status === "done" && workerId)
        await changeRefund(db, workerId, row.id, "held");
      const patch = {
        ...(data.assignedWorkerId !== undefined
          ? {
              nudgedAt: null,
              missedAt: null,
              startAlert: 0,
              startNudge: null,
              changeRequest: Prisma.DbNull
            }
          : {}),
        ...(data.refundStatus === "pending"
          ? {
              assessment: Prisma.DbNull,
              ...(row.status === "serving" && row.startedAt && !row.pausedAt
                ? { pausedAt: new Date(), pauseBy: "refund", pauseReason: "退款审核中" }
                : {})
            }
          : {}),
        ...snapshot,
        ...(row.status === "serving" && data.status === "pendingTake"
          ? {
              carriedMs: Math.min(2147483647, clock(row).elapsed),
              pausedMs: 0,
              pausedAt: null,
              pauseBy: null,
              pauseReason: null
            }
          : {}),
        ...data,
        updatedAt: new Date(Math.max(Date.now(), row.updatedAt.getTime() + 1))
      };
      const { count } = await db.bizOrder.updateMany({
        where: {
          id: row.id,
          updatedAt: row.updatedAt,
          status: row.status,
          assignedWorkerId: row.assignedWorkerId,
          refundStatus: row.refundStatus
        },
        data: patch
      });
      if (count !== 1) throw new ConflictException("订单已变更，请刷新");
      if (
        row.status === "pendingTake" &&
        row.assignedWorkerId &&
        (declined || data.status === "serving")
      )
        await db.workerAccount.update({
          where: { userId: row.assignedWorkerId },
          data: declined ? { declinedJobs: { increment: 1 } } : { acceptedJobs: { increment: 1 } }
        });
      const changed = {
        ...row,
        ...patch,
        changeRequest: data.assignedWorkerId !== undefined ? null : row.changeRequest,
        assessment: data.refundStatus === "pending" ? null : row.assessment
      };
      if (data.status === "serving" && workerId)
        await db.operationsAudit.create({
          data: { target: row.id, actor: workerId, kind: "taken", detail: {} }
        });
      if (declined && row.assignedWorkerId)
        await db.workerCase.create({
          data: {
            kind: "decline",
            userId: row.assignedWorkerId,
            orderId: row.id,
            payload: {
              text: String(data.dispatchLog).split("拒单 ").pop()?.slice(0, 200) ?? "",
              orderNo: row.orderNo
            }
          }
        });
      if (data.refundStatus === "pending") await notify(db, changed, "退款申请已提交", "refund");
      else if (
        data.status ||
        data.startedAt ||
        data.startRequestedAt ||
        data.assignedWorkerId !== undefined ||
        data.disputeReason ||
        data.disputeResult
      )
        await notify(
          db,
          changed,
          data.startRequestedAt
            ? "请确认开始服务"
            : data.disputeResult
              ? "异议已处理"
              : data.disputeReason
                ? "已提交验收异议"
                : changed.status === "pendingTake"
                  ? changed.assignedWorkerId
                    ? "订单已派单"
                    : "等待重新派单"
                  : changed.status === "serving" && !changed.startedAt
                    ? "已接单，等待双方确认开始"
                    : STATUS_LABEL_MAP[changed.status],
          changed.status === "pendingTake" && data.assignedWorkerId ? "assignment" : "order"
        );
      if (data.status === "cancelled" && row.couponId) await release(db, row.id);
      if (row.assignedWorkerId && ["done", "cancelled"].includes(data.status || "")) {
        await db.workerAccount.updateMany({
          where: { userId: row.assignedWorkerId, shift: { path: "$.finish", equals: true } },
          data: { presenceMode: "rest" }
        });
      }
      if (data.status === "done") await settleClub(db, changed);
      if (evidence) await db.orderEvidence.createMany({ data: evidence });
      // 这里只接受直接赋值的字段，返回本次写入的版本，不再读到其他客服随后的改动。
      return {
        ...row,
        ...patch,
        changeRequest: data.assignedWorkerId !== undefined ? null : row.changeRequest,
        assessment: data.refundStatus === "pending" ? null : row.assessment
      };
    };
    return this.prisma.$transaction(apply);
  }
  public async decline(workerId: string, id: string, reason: unknown) {
    const row = await this.prisma.bizOrder.findUnique({ where: { id } });
    const text = clean(reason);
    if (
      !row ||
      row.assignedWorkerId !== workerId ||
      row.status !== "pendingTake" ||
      !text ||
      text.length > 200
    )
      return { code: 400, message: "请检查派单状态及拒单原因", data: null };
    await this.transition(
      row,
      {
        assignedWorkerId: null,
        needsChoice: !row.allowReplacement,
        buyerReadState: null,
        workerName: "",
        assignedAt: "",
        dispatchLog: logDispatch(row, workerId + " 拒单 " + text)
      },
      undefined,
      true
    );
    return { code: 0, message: "ok", data: { success: true } };
  }
  public async feedback(userId: string, id: string, body: Record<string, unknown>) {
    const text = clean(body?.text),
      rating = Number(body?.rating);
    const review = body?.kind === "review";
    if (
      (!review && body?.kind !== "complaint") ||
      !text ||
      text.length > 500 ||
      (review && (!Number.isInteger(rating) || rating < 1 || rating > 5))
    )
      return { code: 400, message: "请检查评分和反馈内容", data: null };
    const changed = await this.prisma.bizOrder.updateMany({
      where: {
        id,
        userId,
        ...(review
          ? { status: BizOrderStatus.done, rating: null }
          : { complaint: null, paidAmount: { gt: 0 } })
      },
      data: review ? { rating, review: text } : { complaint: text }
    });
    if (!changed.count) return { code: 409, message: "订单不符合条件或已提交", data: null };
    return this.getMiniOrder(userId, id);
  }
  public async resolveComplaint(id: string, result: unknown) {
    const resolution = clean(result);
    if (!resolution || resolution.length > 500)
      return { code: 400, message: "请填写处理结果", data: null };
    const changed = await this.prisma.$transaction(async (db) => {
      const result = await db.bizOrder.updateMany({
        where: { id, complaint: { not: null }, resolution: null },
        data: { resolution }
      });
      if (result.count) {
        const row = await db.bizOrder.findUniqueOrThrow({ where: { id } });
        if (row.userId)
          await db.opsEvent.create({
            data: {
              side: "user",
              category: "order",
              userId: row.userId,
              title: "投诉已有处理结果",
              target: id
            }
          });
      }
      return result;
    });
    if (!changed.count) return { code: 409, message: "没有待处理投诉", data: null };
    return this.getOrder(id);
  }
  public async dispatchWorkers() {
    const workers = await this.prisma.workerAccount.findMany({
      where: { status: "active", exitState: "", joinStatus: "approved" },
      select: {
        grade: true,
        shift: true,
        userId: true,
        realName: true,
        presenceMode: true,
        publicProfile: true,
        services: { select: { productId: true, gameName: true, gamePlatform: true } }
      },
      orderBy: { presenceMode: "asc" }
    });
    const counts = await this.prisma.bizOrder.groupBy({
      by: ["assignedWorkerId"],
      where: { status: { in: ["pendingTake", "serving"] }, assignedWorkerId: { not: null } },
      _count: { _all: true }
    });
    const schedule = await this.prisma.bizOrder.findMany({
      where: { status: { in: ["pendingTake", "serving"] }, assignedWorkerId: { not: null } }
    });
    const active = new Map(counts.map((r) => [r.assignedWorkerId, r._count._all]));
    return {
      code: 0,
      message: "ok",
      data: workers.map(({ publicProfile, ...w }) => ({
        ...w,
        workerNickname: publicProfile?.workerNickname,
        workerCode: publicProfile ? workerCode(publicProfile.serial) : "",
        slots: schedule.filter((r) => r.assignedWorkerId === w.userId).map(windowOf),
        active: active.get(w.userId) ?? 0
      }))
    };
  }
  public async assignOrderToWorker(
    orderId: string,
    workerUserId: string,
    revision: string,
    operator = "系统"
  ): Promise<ApiEnvelope<Order>> {
    let targetUserId = (workerUserId ?? "").trim();
    if (!targetUserId) return { code: 400, message: "workerId is required", data: null };

    const row = await this.prisma.bizOrder.findUnique({ where: { id: orderId } });
    if (!row) return { code: 404, message: "order not found", data: null };
    const found = mapRowToOrder(row);

    if (
      !["pendingTake", "serving"].includes(found.status) ||
      found.revision !== revision ||
      found.assignedWorkerId === targetUserId
    ) {
      return { code: 400, message: "请刷新订单并选择其他打手", data: null };
    }
    if (found.refundStatus === "pending") {
      return { code: 400, message: "订单退款处理中，暂不可指派", data: null };
    }

    if (row.needsChoice || (row.allowReplacement === false && row.assignedWorkerId))
      return { code: 409, message: "该订单需老板确认换人", data: null };
    const worker = await this.prisma.workerAccount.findUnique({
      select: { id: true, userId: true, publicProfile: true },
      where: {
        userId: targetUserId,
        services: {
          some: {
            productId: row.productId ?? "",
            gameName: row.gameName ?? "",
            gamePlatform: row.gamePlatform ?? "pc"
          }
        },
        status: WorkerAccountOperationalStatus.active,
        exitState: "",
        joinStatus: WorkerJoinApplicationStatus.approved
      }
    });
    if (!worker) {
      return { code: 400, message: "打手未启用或未授权该商品", data: null };
    }
    // 使用数据库返回的实际账号，避免不同大小写的输入被 MySQL 匹配到同一人。
    targetUserId = worker.userId;
    if (row.userId === targetUserId) {
      return { code: 403, message: "不能将订单指派给下单人本人", data: null };
    }
    const profile = worker.publicProfile;

    const nextRow = await this.transition(row, {
      assignedWorkerId: targetUserId,
      waitSince: new Date(),
      acceptedAt: null,
      startRequestedAt: null,
      startedAt: null,
      status: BizOrderStatus.pendingTake,
      workerName:
        profile?.workerNickname ||
        "认证打手 · " + (profile ? workerCode(profile.serial) : worker.id.slice(-6)),
      dispatchBy: operator,
      dispatchLog: logDispatch(row, operator + " 指派给 " + targetUserId),
      assignedAt: formatCreatedAtFromDate(new Date()),
      updatedAt: new Date()
    });
    return { code: 0, message: "ok", data: mapRowToOrder(nextRow) };
  }

  /** 管理端：撤销指派（仅打手尚未开始执行，即 pendingTake 时可撤销） */
  public async unassignOrder(
    orderId: string,
    revision: string,
    operator = "系统"
  ): Promise<ApiEnvelope<Order>> {
    const row = await this.prisma.bizOrder.findUnique({ where: { id: orderId } });
    if (!row) return { code: 404, message: "order not found", data: null };
    const found = mapRowToOrder(row);

    if (found.status !== "pendingTake") {
      return { code: 400, message: "订单已开始执行，不可撤销指派", data: null };
    }
    if (revision !== found.revision || !(found.assignedWorkerId ?? "").trim()) {
      return { code: 400, message: "订单已变化，请刷新", data: null };
    }

    const nextRow = await this.transition(row, {
      assignedWorkerId: null,
      needsChoice: !row.allowReplacement,
      buyerReadState: null,
      workerName: "",
      dispatchLog: logDispatch(row, operator + " 撤销指派 " + found.assignedWorkerId),
      assignedAt: "",
      updatedAt: new Date()
    });
    return { code: 0, message: "ok", data: mapRowToOrder(nextRow) };
  }

  /** 统计小程序 Tab 数量（基于已筛选的当前用户订单列表） */
  private buildMiniTabCounts(
    mine: { status: OrderStatus; refundStatus: RefundStatus }[]
  ): MiniOrderTabCounts {
    const counts: MiniOrderTabCounts = {
      all: mine.length,
      pendingPay: 0,
      pendingTake: 0,
      serving: 0,
      pendingDone: 0,
      cancelled: 0,
      refundAfterSale: 0
    };

    for (const order of mine) {
      if (order.refundStatus === "pending") {
        counts.refundAfterSale += 1;
        continue;
      }
      if (order.status === "pendingPay") counts.pendingPay += 1;
      else if (order.status === "pendingTake") counts.pendingTake += 1;
      else if (order.status === "serving") counts.serving += 1;
      else if (order.status === "pendingDone") counts.pendingDone += 1;
      else if (order.status === "cancelled") counts.cancelled += 1;
      if (order.refundStatus === "approved") {
        counts.refundAfterSale += 1;
      }
    }

    return counts;
  }

  /**
   * 微信支付回调或本地模拟：待付款 → 待接单。
   */
  public async applyPaymentResult(
    info: Record<string, unknown>,
    expectedId?: string
  ): Promise<boolean> {
    const id = info.out_trade_no;
    const tx = info.transaction_id;
    if (
      typeof id !== "string" ||
      !id ||
      (expectedId !== undefined && id !== expectedId) ||
      info.trade_state !== "SUCCESS" ||
      typeof tx !== "string" ||
      !tx.trim()
    )
      return false;
    const row = await this.prisma.bizOrder.findUnique({
      where: { id },
      include: { user: { select: { wechatOpenId: true, officialAccount: true } } }
    });
    const amount = info.amount as { currency?: string; total?: number } | undefined;
    const expectedPayer = row?.payAppId
      ? row.user?.officialAccount?.appId === row.payAppId
        ? row.user.officialAccount.openId
        : null
      : row?.user?.wechatOpenId;
    const payer = info.payer as { openid?: string } | undefined;
    if (
      !row ||
      row.id !== id ||
      row.codePayment ||
      !this.wechatPayService.matchesMerchant(info, row.payAppId) ||
      (row.payAppId && info.trade_type !== "JSAPI") ||
      !expectedPayer ||
      expectedPayer !== payer?.openid ||
      !amount?.total ||
      amount.total !== Math.round(Number(row.amount) * 100) ||
      amount.currency !== "CNY"
    )
      return false;
    return this.recordPayment(id, tx);
  }

  async verifyCompanyPayment(id: string, trade: string, tx: string, actor: string) {
    check(/^[a-zA-Z0-9_*-]{1,32}$/.test(trade) && /^\d{18,40}$/.test(tx), "单号格式错误");
    const row = await this.prisma.bizOrder.findUnique({ where: { id } });
    if (!row?.codePayment || row.reportedTx !== tx || row.status !== "pendingPay")
      throw new ConflictException("请先由顾客提交匹配的微信交易单号，或刷新核对状态");
    const result = await this.wechatPayService.queryOrderByOutTradeNo(trade).catch(() => {
      throw new ConflictException("未能向微信确认，保持待核实，请稍后重试");
    });
    const time = checkReceipt(result, row, trade, tx, process.env.WECHAT_PAY_MCH_ID || "");
    try {
      if (!(await this.recordPayment(id, tx, { actor, trade, time })))
        throw new ConflictException("状态或流水已变化，请刷新核对");
    } catch (e) {
      if ((e as { code?: string }).code === "P2002") throw new ConflictException("流水已被核销");
      throw e;
    }
    return { code: 0, message: "ok", data: true };
  }
  private async recordPayment(
    id: string,
    tx: string,
    manual?: { actor: string; trade: string; time: Date }
  ): Promise<boolean> {
    return this.prisma.$transaction(async (db) => {
      await db.$queryRaw`SELECT id FROM biz_orders WHERE id = ${id} FOR UPDATE`;
      const row = await db.bizOrder.findUnique({ where: { id } });
      if (!row) return false;
      if (!!manual !== !!row.codePayment) return false;
      if (row.wxTransactionId)
        return row.wxTransactionId === tx && (!manual || row.merchantTradeNo === manual.trade);
      if (manual) {
        if (
          row.status !== "pendingPay" ||
          row.reportedTx !== tx ||
          (await db.bizOrder.count({
            where: { OR: [{ id: manual.trade }, { wxTransactionId: tx }] }
          }))
        )
          return false;
        await db.operationsAudit.create({
          data: {
            actor: manual.actor,
            kind: "company-payment",
            target: id,
            detail: { trade: manual.trade, tx, fen: row.amount.times(100).toNumber() }
          }
        });
      }
      const paymentReceipt =
        tx === "SIMULATED" ? undefined : { create: { tx, trade: manual?.trade ?? id } };
      if (row.status === "cancelled") {
        await db.bizOrder.update({
          where: { id },
          data: {
            wxTransactionId: tx,
            paymentReceipt,
            paidAmount: row.amount,
            paidAt: new Date(),
            payMethod: "微信支付",
            paymentAlert: "取消后到账，请人工核对退款"
          }
        });
        this.logger.error("取消后到账，请人工核对 " + id);
        return true;
      }
      if (row.status !== "pendingPay") return false;
      const paid = await db.bizOrder.update({
        where: { id },
        data: {
          status: "pendingTake",
          waitSince: new Date(),
          ...(await this.dispatchSelection(db, row)),
          paidAmount: row.amount,
          paidAt: manual?.time ?? new Date(),
          payMethod: manual ? "公司收款码" : "微信支付",
          cashier: manual?.actor,
          merchantTradeNo: manual?.trade,
          paymentReceipt,
          wxTransactionId: tx
        }
      });
      await notify(
        db,
        paid,
        paid.assignedWorkerId ? "支付完成，已派单" : "支付完成，等待安排",
        paid.assignedWorkerId ? "assignment" : "order"
      );
      return true;
    });
  }

  /**
   * 小程序 JSAPI 预下单并生成调起参数。生产环境禁止模拟入账。
   */
  public async requestMiniOrderWechatPrepay(
    userId: string,
    orderId: string,
    official = false
  ): Promise<ApiEnvelope<MiniWechatPrepayData>> {
    const row = await this.prisma.bizOrder.findUnique({ where: { id: orderId } });
    if (!row) return { code: 404, message: "order not found", data: null };
    const found = mapRowToOrder(row);
    if ((row.userId ?? "") !== userId) return { code: 403, message: "forbidden", data: null };
    if (found.status !== "pendingPay") {
      return { code: 400, message: "订单状态不可支付", data: null };
    }

    if (row.codePayment)
      return { code: 409, message: "该订单仅支持公司收款码，请在原链接提交交易单号", data: null };
    if ((row.payAppId || null) !== (official ? officialApp() : null))
      return { code: 409, message: "请从原下单渠道支付", data: null };
    if (official && !this.wechatPayService.officialReady())
      return { code: 403, message: "服务号收款暂未开放", data: null };
    if (!official && this.wechatPayService.shouldSimulateImmediatePay()) {
      await this.recordPayment(found.id, "SIMULATED");
      return { code: 0, message: "ok", data: { mockPaid: true } };
    }

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { wechatOpenId: true, officialAccount: true }
    });
    const openid = official
      ? user?.officialAccount?.appId === officialApp()
        ? user.officialAccount.openId
        : ""
      : (user?.wechatOpenId?.trim() ?? "");
    if (!openid) {
      return {
        code: 400,
        message: "未绑定微信用户标识，请从原渠道重新登录",
        data: null
      };
    }

    const amountFen = Math.round(found.amount * 100);
    if (!Number.isSafeInteger(amountFen) || amountFen <= 0)
      return { code: 400, message: "订单金额无效", data: null };

    try {
      const { prepayId } = await this.wechatPayService.jsapiCreateOrder({
        outTradeNo: found.id,
        description: found.serviceTitle,
        amountFen,
        official,
        payerOpenId: openid
      });
      const payment = this.wechatPayService.buildMiniProgramPaymentParams(prepayId, official);
      return { code: 0, message: "ok", data: { mockPaid: false, payment } };
    } catch {
      this.logger.error("预支付失败 " + found.id);
      return { code: 502, message: "微信预支付失败，请联系客服核对订单 " + found.id, data: null };
    }
  }

  /**
   * 小程序：支付成功后主动查单同步状态，兜底微信异步通知延迟/丢失。
   * 查到 SUCCESS 则标记已支付；其它情况返回当前状态、不报错。
   */
  public async syncMiniOrderPayState(userId: string, orderId: string): Promise<ApiEnvelope<Order>> {
    const row = await this.prisma.bizOrder.findUnique({ where: { id: orderId } });
    if (!row) return { code: 404, message: "order not found", data: null };
    if ((row.userId ?? "") !== userId) return { code: 403, message: "forbidden", data: null };

    const found = mapRowToOrder(row);
    // 已不是待付款（回调可能已处理）或未配置真实支付（模拟）时，直接返回当前状态
    if (
      row.codePayment ||
      found.status !== "pendingPay" ||
      this.wechatPayService.shouldSimulateImmediatePay()
    ) {
      return { code: 0, message: "ok", data: found };
    }

    try {
      const result = await this.wechatPayService.queryOrderByOutTradeNo(found.id);
      if (result.trade_state === "SUCCESS" && !(await this.applyPaymentResult(result, found.id))) {
        this.logger.error("查单信息不匹配 " + found.id);
        return { code: 409, message: "支付信息不匹配，请联系客服核对", data: null };
      }
    } catch (e) {
      this.logger.warn(
        `查单同步失败 订单=${found.id}：${e instanceof Error ? e.message : String(e)}`
      );
    }

    const latest = await this.prisma.bizOrder.findUnique({ where: { id: orderId } });
    return { code: 0, message: "ok", data: mapRowToOrder(latest ?? row) };
  }

  /** 分配给指定打手的订单（用于收益结算聚合） */
  public async findOrdersAssignedToWorker(
    workerId: string,
    month?: string,
    id?: string,
    onlySettled = false
  ): Promise<Order[]> {
    const start =
      month && /^\d{4}-(0[1-9]|1[0-2])$/.test(month)
        ? new Date(month + "-01T00:00:00+08:00")
        : undefined;
    const end = start ? new Date(+start + 63 * 86400000) : undefined;
    const rows = await this.prisma.bizOrder.findMany({
      where: {
        id,
        assignedWorkerId: workerId,
        refundStatus: { in: ["none", "rejected"] },
        OR: [
          {
            status: "done",
            ...(start ? { completedAt: { gte: start.toISOString(), lt: end!.toISOString() } } : {})
          },
          ...(onlySettled
            ? []
            : [{ status: { in: [BizOrderStatus.pendingDone, BizOrderStatus.serving] } }])
        ]
      },
      orderBy: { createdAt: "desc" }
    });
    return rows.map(mapRowToOrder);
  }
}
