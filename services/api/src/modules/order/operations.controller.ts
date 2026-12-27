import { qualityStats } from "./ops";
import {
  Controller,
  Get,
  Post,
  Req,
  Body,
  Query,
  UseGuards,
  BadRequestException,
  ForbiddenException,
  ConflictException
} from "@nestjs/common";
import { Header } from "@nestjs/common";
import { createHash } from "crypto";
import { PrismaService } from "../../prisma/prisma.service";
import { MiniAuthGuard } from "../auth/mini-auth.guard";
import { AdminAuthGuard } from "../auth/admin-auth.guard";
import { AdminPermissionGuard } from "../auth/admin-permission.guard";
import { RequireAdminPermissions as permit } from "../auth/admin-permission.decorator";
import { ok, clean, timerAction } from "./ops";
import { funds, reconcile } from "./reconcile";
type Input = Record<string, unknown>;
type Mini = { miniAuth: { sub: string } };
type Admin = { adminAuth: { sub: string } };
@Controller("mini/club")
@UseGuards(MiniAuthGuard)
export class InboxController {
  constructor(private db: PrismaService) {}
  @Post("timer") timer(@Req() r: Mini, @Body() b: Input) {
    return timerAction(this.db, r.miniAuth.sub, b);
  }
  private async scope(r: Mini, b: Input) {
    const userId = r.miniAuth.sub,
      side = b.side === "worker" ? "worker" : "user";
    if (
      side === "worker" &&
      !(await this.db.workerAccount.count({
        where: { userId, joinStatus: "approved", status: "active" }
      }))
    )
      throw new ForbiddenException();
    return { userId, side };
  }
  @Header("Cache-Control", "private, no-store") @Get("inbox") async inbox(
    @Req() r: Mini,
    @Query() q: Input
  ) {
    const scope = await this.scope(r, q);
    const notices = await this.db.homeNotice.findMany({
      where: { enabled: true },
      orderBy: { updatedAt: "desc" },
      take: 50,
      select: { id: true, content: true, updatedAt: true }
    });
    const items = notices.map((n) => ({
      ...scope,
      id:
        "notice-" +
        createHash("sha256")
          .update(JSON.stringify([scope, n.id, n.updatedAt]))
          .digest("hex"),
      target: n.id,
      category: "notice",
      title: n.content.slice(0, 100),
      createdAt: n.updatedAt
    }));
    if (items.length) {
      const ids = items.map((e) => e.id);
      if ((await this.db.opsEvent.count({ where: { ...scope, id: { in: ids } } })) < ids.length)
        await this.db.opsEvent.createMany({ data: items, skipDuplicates: true });
    }
    const where = {
      ...scope,
      OR: [{ category: { not: "notice" } }, { id: { in: items.map((e) => e.id) } }]
    };
    if (q.count)
      return ok({
        unread: await this.db.opsEvent.count({ where: { ...where, readAt: null } }),
        events: []
      });
    const [unread, events] = await this.db.$transaction([
      this.db.opsEvent.count({ where: { ...where, readAt: null } }),
      this.db.opsEvent.findMany({
        where: { ...where, ...(q.unread === "1" ? { readAt: null } : {}) },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 30,
        skip: Math.max(0, Math.min(100000, Math.floor(Number(q.offset) || 0)))
      })
    ]);
    return ok({
      unread,
      events: events.map((e) => ({
        id: e.id,
        category: e.category,
        target: e.target,
        side: e.side,
        createdAt: e.createdAt,
        readAt: e.readAt,
        title: e.category === "notice" ? notices.find((n) => n.id === e.target)?.content : e.title
      }))
    });
  }
  @Post("read") async read(@Req() r: Mini, @Body() b: Input) {
    const scope = await this.scope(r, b);
    if (
      !Array.isArray(b.ids) ||
      !b.ids.length ||
      b.ids.length > 100 ||
      !b.ids.every((x) => typeof x === "string")
    )
      throw new BadRequestException();
    return ok(
      await this.db.opsEvent.updateMany({
        where: { ...scope, id: { in: b.ids }, readAt: null },
        data: { readAt: new Date() }
      })
    );
  }
}
@Controller("club")
@UseGuards(AdminAuthGuard, AdminPermissionGuard)
export class OpsController {
  constructor(private db: PrismaService) {}
  @Header("Cache-Control", "private, no-store") @Get("funds") @permit("order.write") async money() {
    return ok(await funds(this.db));
  }
  @Post("balance") @permit("order.write") async balance(@Req() r: Admin, @Body() b: Input) {
    if (typeof b.fen !== "number" || !Number.isSafeInteger(b.fen) || b.fen < 0 || b.fen > 1e12)
      throw new BadRequestException("请核对余额");
    await this.db.operationsAudit.create({
      data: { kind: "balance", actor: r.adminAuth.sub, target: "merchant", detail: { fen: b.fen } }
    });
    return ok(true);
  }
  @Post("bill") @permit("order.write") async bill(@Req() r: Admin, @Body() b: Input) {
    return ok(await reconcile(this.db, r.adminAuth.sub, b));
  }
  @Get("audit") @permit("order.read") async history(@Query("id") id: string) {
    return ok(
      await this.db.operationsAudit.findMany({
        where: { kind: "timer", target: clean(id) },
        orderBy: { createdAt: "desc" },
        take: 100
      })
    );
  }
  @Get("quality") @permit("worker.audit") async quality(@Query() q: Input) {
    const keyword = clean(q.keyword).slice(0, 40);
    const workers = await this.db.workerAccount.findMany({
      where: {
        joinStatus: "approved",
        ...(keyword
          ? {
              OR: [
                { publicProfile: { workerNickname: { contains: keyword } } },
                { userId: keyword },
                { realName: { contains: keyword } }
              ]
            }
          : {})
      },
      select: {
        id: true,
        userId: true,
        certifications: true,
        publicProfile: { select: { workerNickname: true } },
        acceptedJobs: true,
        declinedJobs: true
      },
      take: 30,
      skip: Math.min(100000, Math.max(0, Math.floor(Number(q.offset) || 0))),
      orderBy: { id: "asc" }
    });
    const ids = workers.map((w) => w.userId);
    const rows = await qualityStats(this.db, ids);
    return ok(
      workers.map((w) => {
        const a = rows.find((x) => x.uid === w.userId);
        return {
          id: w.id,
          name: w.publicProfile?.workerNickname || w.userId,
          tags: w.certifications ?? [],
          accepted: w.acceptedJobs,
          declined: w.declinedJobs,
          total: Number(a?.total ?? 0),
          recent: Number(a?.recent ?? 0),
          good:
            a?.rated && Number(a.rated)
              ? Math.round((Number(a.positive) * 100) / Number(a.rated))
              : null,
          repeat: Number(a?.buyers)
            ? Math.round((Number(a?.repeaters) * 100) / Number(a?.buyers))
            : null,
          hours: Number(a?.hours ?? 0).toFixed(1),
          issues: Number(a?.issues ?? 0)
        };
      })
    );
  }
  @Post("certify") @permit("worker.audit") async certify(@Req() r: Admin, @Body() b: Input) {
    const id = clean(b.id),
      reason = clean(b.reason),
      tags = b.tags;
    if (
      !reason ||
      reason.length > 200 ||
      !Array.isArray(tags) ||
      tags.length > 8 ||
      tags.some((t) => typeof t !== "string" || !t.trim() || t.length > 20 || /\d{11}/.test(t))
    )
      throw new BadRequestException("请核对标签并填写考核依据");
    await this.db.$transaction(async (tx) => {
      const result = await tx.workerAccount.updateMany({
        where: { id, joinStatus: "approved" },
        data: { certifications: tags }
      });
      if (!result.count) throw new ConflictException("打手未通过入驻审核");
      await tx.operationsAudit.create({
        data: { actor: r.adminAuth.sub, target: id, kind: "certify", detail: { reason, tags } }
      });
    });
    return ok(true);
  }
  @Post("verify-complaint") @permit("order.write") async verify(@Req() r: Admin, @Body() b: Input) {
    const id = clean(b.id),
      actor = r.adminAuth.sub,
      reason = clean(b.reason),
      valid = b.valid;
    if (typeof valid !== "boolean" || !reason || reason.length > 200)
      throw new BadRequestException("请填写核实依据");
    await this.db.$transaction(async (tx) => {
      const row = await tx.bizOrder.updateMany({
        where: { id, complaint: { not: null }, complaintConfirmed: null },
        data: { complaintConfirmed: valid, checkedBy: actor }
      });
      if (!row.count) throw new ConflictException("投诉不存在或已经核实");
      await tx.operationsAudit.create({
        data: { actor, target: id, kind: "complaint", detail: { reason, valid } }
      });
    });
    return ok(true);
  }
}
