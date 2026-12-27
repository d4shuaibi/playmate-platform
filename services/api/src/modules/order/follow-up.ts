import { checkWait } from "./shifts";
import { Injectable } from "@nestjs/common";
import { PrismaService } from "../../prisma/prisma.service";
import { OrderService } from "./order.service";
import { OrderAlerts } from "./order-alerts";
import { workerPolicy } from "./worker-policy";
import { notify } from "./ops";
@Injectable()
export class FollowUp {
  constructor(
    private db: PrismaService,
    private orders: OrderService,
    private alerts: OrderAlerts
  ) {}
  private timer?: ReturnType<typeof setInterval>;
  private busy = false;
  onModuleInit() {
    if (process.env.NODE_ENV === "production") {
      this.timer = setInterval(
        () => void this.run().catch(() => console.warn("履约提醒扫描异常")),
        30000
      );
      this.timer.unref();
    }
  }
  onModuleDestroy() {
    clearInterval(this.timer);
  }
  async run() {
    if (this.busy) return;
    this.busy = true;
    try {
      await checkWait(this.db);
      const now = Date.now(),
        p = await workerPolicy(this.db);
      const list = await this.db.bizOrder.findMany({
        where: {
          status: "pendingDone",
          refundStatus: { in: ["none", "rejected"] },
          submittedAt: { lte: new Date(now - p.first * 60000) },
          OR: [
            { reminderStep: { lt: 3 } },
            { autoHours: { gt: 0 }, reminderStep: 3, disputeReason: null, complaint: null }
          ]
        },
        orderBy: { submittedAt: "asc" }
      });
      for (const row of list) {
        if (!row.submittedAt || !row.userId) continue;
        const minutes = (now - +row.submittedAt) / 60000;
        const step = minutes >= p.staff ? 3 : minutes >= p.second ? 2 : 1;
        try {
          if (step > row.reminderStep)
            await this.db.$transaction(async (tx) => {
              const changed = await tx.bizOrder.updateMany({
                where: {
                  id: row.id,
                  updatedAt: row.updatedAt,
                  status: "pendingDone",
                  reminderStep: row.reminderStep
                },
                data: { reminderStep: step }
              });
              if (changed.count)
                await notify(
                  tx,
                  row,
                  step === 3 ? "验收超时，已转客服跟进" : "请核对交付凭证并验收"
                );
            });
          else if (row.autoHours && minutes >= row.autoHours * 60 && p.hours)
            await this.orders.confirmCloseOrderMini(row.userId, row.id, true);
        } catch {
          console.warn("验收状态变化，稍后复查", row.id);
        }
      }
      const appointments = await this.db.bizOrder.findMany({
        where: {
          appointment: { gt: new Date(), lte: new Date(now + 900000) },
          status: { in: ["pendingTake", "serving"] },
          assignedWorkerId: { not: null },
          startedAt: null,
          reminderStep: 0,
          refundStatus: { not: "pending" }
        }
      });
      for (const row of appointments)
        await this.db.$transaction(async (tx) => {
          if (
            (
              await tx.bizOrder.updateMany({
                where: { id: row.id, updatedAt: row.updatedAt, reminderStep: 0 },
                data: { reminderStep: -1 }
              })
            ).count
          )
            await notify(tx, row, "预约即将开始");
        });
      await this.alerts.pushWorkers();
    } finally {
      this.busy = false;
    }
  }
}
