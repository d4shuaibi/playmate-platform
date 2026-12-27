import {
  BadRequestException,
  Controller,
  ForbiddenException,
  Get,
  Header,
  Query,
  Req,
  UseGuards
} from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../../prisma/prisma.service";
import { AdminAuthGuard } from "../auth/admin-auth.guard";
import { AdminPermissionGuard } from "../auth/admin-permission.guard";
import { RequireAdminPermissions } from "../auth/admin-permission.decorator";
import type { AdminAccessPayload } from "../auth/admin-auth.types";

const day = 86400000,
  offset = 8 * 3600000;
const localDate = (ms: number) => new Date(ms + offset).toISOString().slice(0, 10);
function parseDay(value: string) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    throw new BadRequestException("日期格式应为 YYYY-MM-DD");
  const ms = Date.parse(value + "T00:00:00+08:00");
  if (!Number.isFinite(ms) || localDate(ms) !== value || value < "2000-01-01")
    throw new BadRequestException("无效日期");
  return ms;
}
export function period(from: string, to: string, now = Date.now()) {
  const start = parseDay(from),
    last = parseDay(to);
  const days = (last - start) / day + 1;
  if (days < 1 || days > 366 || last > now)
    throw new BadRequestException("请选择截至今天、最长 366 天的日期范围");
  const end = Math.min(last + day, now);
  const unit = days === 1 ? "hour" : days <= 62 ? "day" : "month";
  const labels: string[] = [];
  for (let t = start; t < last + day; t += unit === "hour" ? 3600000 : day) {
    const label = new Date(t + offset)
      .toISOString()
      .slice(0, unit === "hour" ? 13 : unit === "day" ? 10 : 7);
    if (labels[labels.length - 1] !== label) labels.push(label);
  }
  return {
    start: new Date(start),
    end: new Date(end),
    priorStart: new Date(start - days * day),
    priorEnd: new Date(end - days * day),
    unit,
    labels
  };
}
type DB = Prisma.TransactionClient;
type Row = Record<string, number | bigint | Prisma.Decimal | null>;
const numbers = (row: Row) =>
  Object.fromEntries(Object.entries(row).map(([k, v]) => [k, Number(v ?? 0)]));
// 历史订单缺少入账时间。只在缺失时按创建日归集，避免使用会随评价更新的 updatedAt。
const eventRange = (field: Prisma.Sql, start: Date, end: Date) =>
  Prisma.sql`((${field} >= ${start} AND ${field} < ${end}) OR (${field} IS NULL AND createdAt >= ${start} AND createdAt < ${end}))`;
const paid = Prisma.sql`paidAt`,
  refunded = Prisma.sql`refundedAt`;
async function summarize(db: DB, start: Date, end: Date) {
  const [row] = await db.$queryRaw<Row[]>`SELECT * FROM
 (SELECT COUNT(*) ordersCount, SUM(paidAmount>0) converted, SUM(status='done') completed,
 SUM(status='cancelled' AND refundStatus<>'approved') cancelled, AVG(NULLIF(rating,0)) rating,COUNT(NULLIF(rating,0)) reviews,
 SUM(complaint IS NOT NULL AND complaint<>'') complaints FROM biz_orders
 WHERE createdAt>=${start} AND createdAt<${end}) o
 CROSS JOIN (SELECT SUM(paidAmount) gross,COUNT(*) payments,COUNT(DISTINCT userId) buyers,
 SUM(paidAt IS NULL) legacyPaid FROM biz_orders WHERE paidAmount>0 AND ${eventRange(paid, start, end)}) p
 CROSS JOIN (SELECT SUM(paidAmount) refunds,COUNT(*) refundedCount,SUM(refundedAt IS NULL) legacyRefunds FROM biz_orders
 WHERE refundStatus='approved' AND ${eventRange(refunded, start, end)}) r
 CROSS JOIN (SELECT COUNT(*) registrations FROM User WHERE role<>'ADMIN' AND createdAt>=${start} AND createdAt<${end}) u
 CROSS JOIN (SELECT COUNT(*) workers FROM WorkerAccount WHERE createdAt>=${start} AND createdAt<${end}) w`;
  const n = numbers(row);
  return { ...n, net: Math.round(n.gross * 100 - n.refunds * 100) / 100 };
}
@Controller("overview")
@UseGuards(AdminAuthGuard, AdminPermissionGuard)
@RequireAdminPermissions("system_overview.view")
export class OverviewController {
  constructor(private readonly prisma: PrismaService) {}
  @Get()
  @Header("Cache-Control", "private, no-store")
  async get(
    @Req() req: { adminAuth?: AdminAccessPayload },
    @Query("from") from: string,
    @Query("to") to: string
  ) {
    if (req.adminAuth?.role !== "owner") throw new ForbiddenException("仅老板可查看经营总览");
    const now = Date.now();
    const { start, end, priorStart, priorEnd, unit, labels } = period(from, to, now);
    const fmt = unit === "hour" ? "%Y-%m-%dT%H" : unit === "day" ? "%Y-%m-%d" : "%Y-%m";
    const data = await this.prisma.$transaction(
      async (db) => {
        const current = await summarize(db, start, end);
        const previous = await summarize(db, priorStart, priorEnd);
        const [totals] = await db.$queryRaw<
          Row[]
        >`SELECT SUM(paidAmount) gross,SUM(IF(refundStatus='approved',paidAmount,0)) refunds,
 SUM(refundStatus='pending') pendingRefunds,SUM(IF(refundStatus='pending',paidAmount,0)) pendingAmount,
 SUM(refundStatus='pending' AND refundNo IS NULL) reviewRefunds,
 SUM(refundStatus='pending' AND refundPhase='insufficient') lowFunds,
 SUM(IF(refundStatus='pending' AND refundPhase='insufficient',paidAmount,0)) lowAmount,
 SUM(refundStatus='pending' AND refundNo IS NOT NULL AND refundNextAt IS NULL) manualRefunds,
 SUM(IF(refundStatus='pending' OR (refundStatus<>'approved' AND paidAmount>0 AND status NOT IN ('cancelled','done')),paidAmount,0)) reserve,
 SUM(IF(refundStatus NOT IN ('pending','approved') AND status='done' AND COALESCE(paidAt,createdAt)>=${new Date(now - 365 * day)},paidAmount,0)) completedExposure,
 (SELECT COALESCE(SUM(amount),0)/100 FROM WorkerWithdrawal w WHERE w.status='approved' AND w.scheduledDay<=${localDate(now + ((8 - new Date(now + offset).getUTCDay()) % 7) * day)} AND NOT EXISTS (SELECT 1 FROM WorkerCredit c WHERE c.userId=w.userId AND c.state='held')) payoutDue,
 SUM(status='pendingTake' AND refundStatus NOT IN ('pending','approved') AND assignedWorkerId IS NULL) unassigned,
 SUM(status='serving' AND refundStatus NOT IN ('pending','approved')) serving,
 SUM(status='pendingDone' AND refundStatus NOT IN ('pending','approved')) awaiting,
 SUM(complaint IS NOT NULL AND complaint<>'' AND (resolution IS NULL OR resolution='')) unresolved,
 (SELECT COUNT(*) FROM User WHERE role<>'ADMIN') users,
 (SELECT COUNT(*) FROM WorkerAccount WHERE status='active' AND joinStatus='approved') activeWorkers
 FROM biz_orders`;
        const rows = await db.$queryRaw<
          (Row & { bucket: string })[]
        >`SELECT DATE_FORMAT(DATE_ADD(eventTime,INTERVAL 8 HOUR),${fmt}) bucket,
 SUM(inflow) gross,SUM(outflow) refunds,SUM(newUsers) registrations,SUM(newOrders) ordersCount FROM (
 SELECT COALESCE(paidAt,createdAt) eventTime,paidAmount inflow,0 outflow,0 newUsers,0 newOrders FROM biz_orders WHERE paidAmount>0 AND ${eventRange(paid, start, end)}
 UNION ALL SELECT COALESCE(refundedAt,createdAt),0,paidAmount,0,0 FROM biz_orders WHERE refundStatus='approved' AND ${eventRange(refunded, start, end)}
 UNION ALL SELECT createdAt,0,0,1,0 FROM User WHERE role<>'ADMIN' AND createdAt>=${start} AND createdAt<${end}
 UNION ALL SELECT createdAt,0,0,0,1 FROM biz_orders WHERE createdAt>=${start} AND createdAt<${end}
 ) events GROUP BY bucket ORDER BY bucket`;
        const points = new Map(rows.map(({ bucket, ...values }) => [bucket, numbers(values)]));
        const trend = labels.map((label) => ({
          label,
          gross: 0,
          refunds: 0,
          registrations: 0,
          ordersCount: 0,
          ...points.get(label)
        }));
        const top = await db.$queryRaw<
          { title: string; gross: Prisma.Decimal; payments: bigint }[]
        >`SELECT MAX(serviceTitle) title,SUM(paidAmount) gross,COUNT(*) payments FROM biz_orders WHERE paidAmount>0 AND ${eventRange(paid, start, end)} GROUP BY COALESCE(productId,serviceTitle) ORDER BY gross DESC,payments DESC,title LIMIT 5`;
        return {
          current,
          previous,
          totals: numbers(totals),
          trend,
          top: top.map((r) => ({
            title: r.title,
            gross: Number(r.gross),
            payments: Number(r.payments)
          }))
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 15000 }
    );
    return {
      code: 0,
      message: "ok",
      data: {
        ...data,
        unit,
        asOf: new Date(now).toISOString(),
        priorFrom: localDate(priorStart.getTime()),
        priorTo: localDate(start.getTime() - day)
      }
    };
  }
}
