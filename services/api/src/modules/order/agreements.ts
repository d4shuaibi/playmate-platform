import { ConflictException } from "@nestjs/common";
import { PrismaService } from "../../prisma/prisma.service";
import { clean, ok, notify, clock } from "./ops";
import { waitAction, Shift } from "./shifts";
import { Prisma } from "@prisma/client";
type Input = Record<string, unknown>;
const requireText = (v: unknown, max = 300) => {
  const text = clean(v);
  if (!text || text.length > max) throw new ConflictException("请检查说明内容和长度");
  return text;
};
export async function saveShift(db: PrismaService, userId: string, b: Input) {
  const s = b as Shift;
  if (
    !Array.isArray(s.days) ||
    s.days.some((n) => !Number.isInteger(n) || n < 0 || n > 6) ||
    !Array.isArray(s.products) ||
    s.products.some((n) => typeof n !== "string") ||
    !Number.isInteger(s.start) ||
    !Number.isInteger(s.end) ||
    s.start! < 0 ||
    s.end! > 24 ||
    s.end! <= s.start!
  )
    throw new ConflictException("请选择有效时段");
  const free = clean(s.free);
  if (free && !/^([01]\d|2[0-3]):[0-5]\d$/.test(free))
    throw new ConflictException("预计空闲时间应为 HH:mm");
  const shift = {
    days: s.days,
    products: s.products,
    leave: !!s.leave,
    finish: !!s.finish,
    noBooking: !!s.noBooking,
    start: Number(s.start),
    end: Number(s.end),
    free
  };
  await db.workerAccount.update({
    where: { userId, status: "active", exitState: "" },
    data: {
      shift,
      ...(shift.leave ? { presenceMode: "rest" } : shift.finish ? { presenceMode: "away" } : {})
    }
  });
  return ok(true);
}
export async function serviceChange(db: PrismaService, uid: string, b: Input) {
  const id = clean(b.id),
    act = clean(b.act);
  if (act === "exit" || act === "nudge") {
    await waitAction(db, uid, id, act === "exit");
    return ok(true);
  }
  return db.$transaction(async (tx) => {
    const row = await tx.bizOrder.findUniqueOrThrow({ where: { id } });
    const worker = uid === row.assignedWorkerId;
    const old = row.changeRequest as Input | null;
    if (
      !row.assignedWorkerId ||
      (!worker && uid !== row.userId) ||
      row.status !== "serving" ||
      row.refundStatus === "pending" ||
      row.updatedAt.toISOString() !== b.revision
    )
      throw new ConflictException("订单已变化，请刷新");
    let data: Prisma.BizOrderUpdateInput, title: string;
    if (act === "propose" && worker && old?.state !== "pending") {
      const text = requireText(b.text),
        extra = Number(b.extra || 0);
      if (!Number.isInteger(extra) || extra < 0 || extra > 240 || (extra && !row.durationMin))
        throw new ConflictException("仅计时单可免费延长0至240分钟");
      data = { changeRequest: { state: "pending", text, extra, at: new Date().toISOString() } };
      title = "打手提出免费服务变更，请核对";
    } else if (
      old?.state === "pending" &&
      (worker ? act === "withdraw" : ["agree", "reject"].includes(act))
    ) {
      const yes = act === "agree";
      data = { changeRequest: { ...old, state: act } as Prisma.InputJsonObject };
      if (yes) {
        const rules = [
          row.rules,
          "双方确认变更：" +
            clean(old.text) +
            (old.extra ? " · 免费延长" + Number(old.extra) + "分钟" : "")
        ]
          .filter(Boolean)
          .join("\n");
        if (rules.length > 12000) throw new ConflictException("约定过长，请联系客服");
        data.rules = rules;
        data.durationMin = { increment: Number(old.extra) };
      }
      title = yes ? "双方已确认变更" : "变更未生效，继续原约定";
    } else throw new ConflictException("无权操作或已处理");
    await tx.bizOrder.update({ where: { id, updatedAt: row.updatedAt }, data });
    await tx.operationsAudit.create({
      data: {
        actor: uid,
        kind: "change",
        target: id,
        detail: { act, before: row.rules, request: data.changeRequest as Prisma.InputJsonObject }
      }
    });
    await notify(tx, row, title, "timer");
    return ok(true);
  });
}
export async function assess(db: PrismaService, actor: string, b: Input) {
  const id = clean(b.id),
    reason = requireText(b.reason, 500),
    responsibility = clean(b.responsibility),
    suggest = clean(b.suggest);
  if (
    !["老板", "打手", "平台", "游戏异常", "双方协商"].includes(responsibility) ||
    !["全额退款", "驳回并协商继续履约"].includes(suggest)
  )
    throw new ConflictException("请选择责任和处理建议");
  return db.$transaction(async (tx) => {
    const r = await tx.bizOrder.findUniqueOrThrow({ where: { id } });
    if (r.refundStatus !== "pending" || r.refundNo || b.revision !== r.updatedAt.toISOString())
      throw new ConflictException("请刷新退款申请");
    const assessment = {
      responsibility,
      reason,
      suggest,
      minutes: Math.floor(clock(r).elapsed / 60000),
      at: new Date().toISOString()
    };
    await tx.bizOrder.update({ where: { id, updatedAt: r.updatedAt }, data: { assessment } });
    await tx.operationsAudit.create({
      data: { kind: "refundAssessment", target: id, actor, detail: assessment }
    });
    await notify(tx, r, "客服已核实退款申请，请查看处理建议", "refund");
    return ok(true);
  });
}
export async function resources(db: PrismaService) {
  const item = await db.clubConfig.findUnique({ where: { id: "workerResources" } });
  return ok(
    item?.rules || {
      news: "",
      training: "开工前确认约定，交付后上传凭证。遇到争议请保留沟通记录，联系平台客服。",
      featured: []
    }
  );
}
export async function publish(db: PrismaService, actor: string, b: Input) {
  const id = "workerResources",
    rules = {
      news: clean(b.news).slice(0, 3000),
      training: clean(b.training).slice(0, 6000),
      featured: Array.isArray(b.featured)
        ? b.featured.filter((x): x is string => typeof x === "string").slice(0, 50)
        : []
    };
  await db.clubConfig.upsert({
    where: { id },
    create: { id, rules, operator: actor },
    update: { rules, operator: actor }
  });
  return ok(true);
}
