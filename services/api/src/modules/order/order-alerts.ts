import { Injectable, ConflictException } from "@nestjs/common";
import { PrismaService } from "../../prisma/prisma.service";
import { WechatAccessTokenService } from "../auth/wechat-access-token.service";
import { wechatOpenApiUrl, useWechatOpenApiProxy } from "../../lib/wechat-openapi";
import { httpsJson } from "../../lib/https-json";
import type { BizOrder, OrderAlert } from "@prisma/client";
const status = (o: BizOrder) =>
  o.refundStatus === "pending"
    ? "退款中"
    : o.refundStatus === "approved"
      ? "已退款"
      : o.needsChoice && o.status === "pendingTake"
        ? "待重选"
        : o.disputeReason && !o.disputeResult && o.status === "pendingDone"
          ? "异议中"
          : {
              pendingPay: "待付款",
              pendingTake: o.assignedWorkerId ? "待接单" : "待派单",
              serving: o.startedAt ? "服务中" : "待开始",
              pendingDone: "待验收",
              done: "已完成",
              cancelled: "已取消"
            }[o.status];
const snapshot = (o: BizOrder) =>
  JSON.stringify([status(o), o.assignedWorkerId, o.refundStatus, Boolean(o.disputeResult)]);
@Injectable()
export class OrderAlerts {
  constructor(
    private db: PrismaService,
    private token: WechatAccessTokenService
  ) {}
  private timer?: ReturnType<typeof setInterval>;
  private busy = false;
  template() {
    const id = process.env.WECHAT_ORDER_TEMPLATE_ID?.trim();
    const ready =
      useWechatOpenApiProxy() ||
      !!(process.env.WECHAT_MINI_APPID && process.env.WECHAT_MINI_SECRET);
    return ready && id && this.fields() ? id : "";
  }
  private fields() {
    try {
      const raw = JSON.parse(process.env.WECHAT_ORDER_TEMPLATE_FIELDS || "{}") as Record<
        string,
        string
      >;
      const entries = Object.entries(raw);
      return entries.length &&
        entries.every(
          ([k, v]) =>
            /^(thing|character_string|phrase|amount|time|number)\d+$/.test(k) &&
            ["title", "orderType", "orderNo", "status", "amount", "time"].includes(v)
        )
        ? entries
        : null;
    } catch {
      return null;
    }
  }
  async register(userId: string, id: string, templateId: string, milestone = "next") {
    const row = await this.db.bizOrder.findFirst({ where: { id, userId } });
    if (!row || !templateId || templateId !== this.template())
      throw new ConflictException("订单或消息模板不可用");
    if (!["next", "serving", "pendingDone", "refund"].includes(milestone))
      throw new ConflictException("请选择提醒节点");
    const data = {
      milestone,
      userId,
      templateId,
      baseline: snapshot(row),
      observedAt: row.updatedAt,
      tries: 0,
      nextAt: new Date(),
      state: "waiting",
      result: null
    };
    await this.db.orderAlert.upsert({
      where: { orderId: id },
      create: { orderId: id, ...data },
      update: data
    });
    return true;
  }
  onModuleInit() {
    if (!this.template() || process.env.NODE_ENV !== "production") return;
    this.timer = setInterval(
      () => void this.run().catch(() => console.warn("订阅提醒扫描失败")),
      15000
    );
    this.timer.unref();
  }
  onModuleDestroy() {
    clearInterval(this.timer);
  }
  async run() {
    if (this.busy) return;
    this.busy = true;
    try {
      // 只扫描订单发生变化的授权，避免长期未变化的订单挤占通知队列。
      const rows = await this.db.$queryRaw<
        OrderAlert[]
      >`SELECT a.* FROM OrderAlert a JOIN biz_orders o ON o.id=a.orderId WHERE a.state='waiting' AND a.nextAt<=${new Date()} AND (a.observedAt IS NULL OR o.updatedAt<>a.observedAt) ORDER BY a.nextAt LIMIT 100`;
      if (!rows.length) return;
      const orders = await this.db.bizOrder.findMany({
        where: { id: { in: rows.map((a) => a.orderId) } },
        include: { user: { select: { wechatOpenId: true } } }
      });
      for (const a of rows) {
        const o = orders.find((x) => x.id === a.orderId);
        if (
          !o ||
          o.userId !== a.userId ||
          !o.user?.wechatOpenId ||
          a.templateId !== this.template()
        ) {
          await this.db.orderAlert.deleteMany({
            where: { orderId: a.orderId, baseline: a.baseline }
          });
          continue;
        }
        const exceptional =
          o.needsChoice ||
          o.status === "cancelled" ||
          o.refundStatus === "approved" ||
          (o.refundStatus === "rejected" && a.milestone === "refund");
        const reached =
          a.milestone === "next" ||
          exceptional ||
          (a.milestone === "serving" && !!o.startedAt) ||
          (a.milestone === "pendingDone" && !!o.submittedAt);
        if (!reached || snapshot(o) === a.baseline) {
          await this.db.orderAlert.updateMany({
            where: { orderId: a.orderId, state: "waiting", baseline: a.baseline },
            data: { observedAt: o.updatedAt, nextAt: new Date(Date.now() + 15000) }
          });
          continue;
        }
        await this.send(a, o, o.user.wechatOpenId);
      }
    } finally {
      this.busy = false;
    }
  }
  workerTemplate() {
    return useWechatOpenApiProxy() ||
      (process.env.WECHAT_MINI_APPID && process.env.WECHAT_MINI_SECRET)
      ? process.env.WECHAT_WORKER_TEMPLATE_ID?.trim() || ""
      : "";
  }
  // 模板 75801 仅用于新派单。已经接单、转派、退款的订单不消耗授权。
  async pushWorkers() {
    const template_id = this.workerTemplate();
    if (!template_id) return;
    const rows = await this.db.workerAccount.findMany({
      where: { status: "active", pushAt: { not: null } },
      select: { userId: true, pushAt: true }
    });
    for (const { userId, pushAt } of rows) {
      if (!pushAt) continue;
      const events = await this.db.opsEvent.findMany({
        where: { userId, side: "worker", createdAt: { gt: pushAt }, category: "assignment" },
        select: { target: true },
        orderBy: { createdAt: "asc" }
      });
      if (!events.length) continue;
      const orders = await this.db.bizOrder.findMany({
        where: {
          id: { in: events.map((e) => e.target) },
          assignedWorkerId: userId,
          status: "pendingTake",
          refundStatus: { in: ["none", "rejected"] },
          paidAmount: { gt: 0 }
        },
        select: { id: true, orderNo: true, serviceTitle: true, createdAt: true, amount: true }
      });
      const order = events.map((e) => orders.find((item) => item.id === e.target)).find(Boolean);
      if (!order) continue;
      const user = await this.db.user.findUnique({ where: { id: userId } });
      if (
        !user?.wechatOpenId ||
        !(
          await this.db.workerAccount.updateMany({
            where: { userId, pushAt, status: "active" },
            data: { pushAt: null, pushStatus: "发送中" }
          })
        ).count
      )
        continue;
      let result = "未送达，请重新授权";
      try {
        const url = wechatOpenApiUrl("/cgi-bin/message/subscribe/send");
        if (!useWechatOpenApiProxy())
          url.searchParams.set("access_token", await this.token.getAccessToken());
        const res = await httpsJson<{ errcode: number }>(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            touser: user.wechatOpenId,
            template_id,
            page: "pages/worker-order-detail/index?id=" + encodeURIComponent(order.id),
            data: {
              thing1: { value: Array.from(order.serviceTitle).slice(0, 20).join("") },
              thing6: { value: "新订单已派给您，请及时确认接单" },
              amount2: { value: order.amount.toFixed(2) + "元" },
              character_string5: { value: order.orderNo },
              time4: {
                value: new Date(+order.createdAt + 28800000)
                  .toISOString()
                  .slice(0, 16)
                  .replace("T", " ")
              }
            }
          })
        });
        if (res.errcode === 0) result = "已发送，请再次订阅";
      } catch {
        result = "发送异常，请重新授权";
      }
      await this.db.workerAccount.updateMany({
        where: { userId, pushAt: null, pushStatus: "发送中" },
        data: { pushStatus: result }
      });
    }
  }
  private async send(a: OrderAlert, o: BizOrder, touser: string) {
    const where = { orderId: a.orderId, baseline: a.baseline, state: "waiting", nextAt: a.nextAt };
    const lease = new Date(Date.now() + 120000);
    if (
      !(
        await this.db.orderAlert.updateMany({
          where,
          data: { nextAt: lease, tries: { increment: 1 } }
        })
      ).count
    )
      return;
    const values: Record<string, string> = {
      orderType: "游戏陪玩",
      title: Array.from(o.serviceTitle).slice(0, 20).join(""),
      orderNo: o.orderNo,
      status: status(o),
      amount: o.amount.toFixed(2) + "元",
      time: new Date(Date.now() + 28800000).toISOString().slice(0, 16).replace("T", " ")
    };
    const data = Object.fromEntries(
      (this.fields() ?? []).map(([k, v]) => [k, { value: values[v] }])
    );
    let code = -1;
    try {
      const url = wechatOpenApiUrl("/cgi-bin/message/subscribe/send");
      if (!useWechatOpenApiProxy())
        url.searchParams.set("access_token", await this.token.getAccessToken());
      const res = await httpsJson<{ errcode: number }>(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          touser,
          template_id: a.templateId,
          page: "pages/order-detail/index?id=" + encodeURIComponent(o.id),
          data
        })
      });
      code = res.errcode;
    } catch {
      code = -1;
    }
    await this.db.orderAlert.updateMany({
      where: { ...where, nextAt: lease },
      data: {
        state: code === 0 ? "sent" : code === -1 && a.tries < 2 ? "waiting" : "failed",
        result: String(code)
      }
    });
  }
}
