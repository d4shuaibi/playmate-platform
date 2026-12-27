import { Injectable } from "@nestjs/common";
import type { OpsEvent, BizOrder } from "@prisma/client";
import { PrismaService } from "../../prisma/prisma.service";
import { officialApp, officialOrigin } from "../auth/official-config";
import { httpsJson } from "../../lib/https-json";

type Token = { access_token?: string; expires_in?: number };
const post = <T>(path: string, data: unknown) =>
  httpsJson<T>("https://api.weixin.qq.com/cgi-bin/" + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data)
  });
function template(worker: boolean) {
  const prefix = worker ? "WECHAT_OA_WORKER" : "WECHAT_OA_ORDER";
  const id = process.env[prefix + "_TEMPLATE_ID"]?.trim();
  if (!id || !officialOrigin() || !process.env.WECHAT_OA_SECRET?.trim()) return null;
  try {
    const fields = Object.entries(
      JSON.parse(process.env[prefix + "_TEMPLATE_FIELDS"] || "{}") as Record<string, string>
    );
    if (
      !fields.length ||
      fields.some(
        ([key, value]) =>
          !/^([a-z_]+)[0-9]+$/.test(key) ||
          !["orderNo", "title", "amount", "status", "time", "orderType"].includes(value)
      )
    )
      return null;
    return { id, fields };
  } catch {
    return null;
  }
}
// 只为新事件入队。派单和订单进度分别使用各自的服务号模板。
export function queueOfficial(side: string, category: string) {
  if (side === "worker" && category !== "assignment") return {};
  if (!template(side === "worker")) return {};
  return { pushState: "queued", pushAfter: new Date() };
}
export function officialFields(fields: string[][], e: OpsEvent, row: BizOrder) {
  const values: Record<string, string> = {
    orderNo: row.orderNo,
    title: row.serviceTitle,
    amount: Number(row.amount).toFixed(2) + "元",
    status: e.side === "worker" ? "待接单" : e.title.split(" · ")[0],
    time: new Date(e.createdAt.getTime() + 28800000).toISOString().slice(0, 19).replace("T", " "),
    orderType: "陪玩服务"
  };
  return Object.fromEntries(
    fields.map(([key, name]) => [
      key,
      {
        value: Array.from(values[name])
          .slice(0, key.startsWith("phrase") ? 5 : key.startsWith("thing") ? 20 : 32)
          .join("")
      }
    ])
  );
}
@Injectable()
export class OfficialAlerts {
  constructor(private db: PrismaService) {}
  private cached?: { value: string; until: number };
  private timer?: ReturnType<typeof setInterval>;
  private busy = false;
  onModuleInit() {
    if (process.env.NODE_ENV !== "production" || (!template(true) && !template(false))) return;
    this.timer = setInterval(
      () => void this.run().catch(() => console.warn("服务号通知扫描失败")),
      10000
    );
    this.timer.unref();
  }
  onModuleDestroy() {
    clearInterval(this.timer);
  }
  private async access() {
    if (this.cached && this.cached.until > Date.now()) return this.cached.value;
    const v = await post<Token>("stable_token", {
      grant_type: "client_credential",
      appid: officialApp(),
      secret: process.env.WECHAT_OA_SECRET?.trim(),
      force_refresh: false
    });
    if (!v.access_token) throw Error("服务号令牌不可用");
    this.cached = {
      value: v.access_token,
      until: Date.now() + Math.max(0, (v.expires_in || 7200) - 300) * 1000
    };
    return v.access_token;
  }
  private async deliver(e: OpsEvent) {
    const worker = e.side === "worker",
      cfg = template(worker);
    if (!cfg || Date.now() - e.createdAt.getTime() > 3600000) return "skipped";
    const [identity, row] = await Promise.all([
      this.db.officialIdentity.findUnique({ where: { userId: e.userId } }),
      this.db.bizOrder.findUnique({ where: { id: e.target } })
    ]);
    if (!row || identity?.appId !== officialApp() || !identity) return "skipped";
    if (worker) {
      if (
        row.assignedWorkerId !== e.userId ||
        row.status !== "pendingTake" ||
        ["approved", "pending"].includes(row.refundStatus) ||
        !(await this.db.workerAccount.count({
          where: { userId: e.userId, status: "active", joinStatus: "approved" }
        }))
      )
        return "skipped";
    } else if (row.userId !== e.userId) return "skipped";
    const path = worker ? "me/index?workerOrder=" : "order-detail/index?id=";
    const result = await post<{ errcode: number }>(
      "message/template/send?access_token=" + encodeURIComponent(await this.access()),
      {
        touser: identity.openId,
        template_id: cfg.id,
        client_msg_id: e.id,
        url: officialOrigin() + "/#/pages/" + path + encodeURIComponent(row.id),
        data: officialFields(cfg.fields, e, row)
      }
    );
    if (result.errcode === 0) return "sent";
    if ([40001, 40014, 42001].includes(result.errcode)) this.cached = undefined;
    if ([-1, 40001, 40014, 42001, 45009].includes(result.errcode)) throw Error("稍后重试");
    return "failed:" + String(result.errcode);
  }
  async run() {
    if (this.busy) return;
    this.busy = true;
    try {
      const rows = await this.db.opsEvent.findMany({
        where: { pushState: "queued", pushAfter: { lte: new Date() } },
        orderBy: { pushAfter: "asc" },
        take: 50
      });
      for (const e of rows) {
        // 租约在发送前原子领取，宕机可恢复；消息 ID 在重试时保持不变。
        const where = { id: e.id, pushState: "queued", pushAttempts: e.pushAttempts };
        const claim = await this.db.opsEvent.updateMany({
          where: { ...where, pushAfter: { lte: new Date() } },
          data: { pushAfter: new Date(Date.now() + 120000), pushAttempts: { increment: 1 } }
        });
        if (!claim.count) continue;
        const result = await this.deliver(e).catch(() =>
          e.pushAttempts >= 2 ? "failed:network" : "queued"
        );
        await this.db.opsEvent.updateMany({
          where: { ...where, pushAttempts: e.pushAttempts + 1 },
          data: {
            pushResult: result,
            pushState: result.split(":")[0],
            pushAfter:
              result === "queued" ? new Date(Date.now() + 30000 * (e.pushAttempts + 1)) : null
          }
        });
      }
    } finally {
      this.busy = false;
    }
  }
}
