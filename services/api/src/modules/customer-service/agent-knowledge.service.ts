import {
  BadRequestException,
  ConflictException,
  Injectable,
  OnModuleDestroy,
  OnModuleInit
} from "@nestjs/common";
import { createHash, randomUUID } from "node:crypto";
import {
  catalog,
  publishCatalog,
  type ProductScope,
  type KnowledgeDocument
} from "@playmate/agent/server";
import { PrismaService } from "../../prisma/prisma.service";

const groups = [
  ["scope", "服务内容和交付", ["服务地图", "服务人数", "预计时长", "计时分钟", "保底目标"]],
  ["timing", "暂停、掉线、超时与换人", ["暂停规则", "掉线处理", "超时处理", "换人规则"]],
  [
    "after",
    "物资归属、损失、炸单和退款",
    ["装备损失", "老板失误处理", "物资归属", "保底未达处理", "炸单处理", "退款说明"]
  ]
] as const;
const id = "shop";

@Injectable()
export class AgentKnowledgeService implements OnModuleInit, OnModuleDestroy {
  constructor(private readonly db: PrismaService) {}
  private timer?: ReturnType<typeof setInterval>;
  private working = false;
  onModuleInit() {
    // MySQL 本身就是持久化的同步来源。服务重启、分类批量停用、直接删商品都能补偿。
    this.timer = setInterval(
      () => void this.tick().catch(() => console.warn("知识库巡检失败，请检查 MySQL")),
      30000
    );
    this.timer.unref();
  }
  onModuleDestroy() {
    clearInterval(this.timer);
  }

  async snapshot() {
    const [rules, products] = await this.db.$transaction([
      this.db.agentRule.findMany({ orderBy: { id: "asc" } }),
      this.db.product.findMany({
        where: { status: "enabled", soldOut: false, category: { disabled: false } },
        orderBy: { id: "asc" },
        select: {
          id: true,
          name: true,
          serviceSpecs: true,
          descriptionLines: true,
          notices: true,
          category: { select: { gameName: true, gamePlatform: true } }
        }
      })
    ]);
    const docs: KnowledgeDocument[] = rules
      .filter((r) => r.enabled)
      .map((r) => ({
        id: r.id,
        title: r.title,
        content: r.content,
        tags: ["guide"],
        source: "manual:public",
        updatedAt: r.updatedAt.getTime()
      }));
    const scopes: ProductScope[] = [];
    for (const p of products) {
      const platform = p.category.gamePlatform === "pc" ? "端游" : "手游";
      const source = "product:" + p.id;
      const name = [p.category.gameName, platform, p.name].join(" · ");
      scopes.push({ id: p.id, platform, source, mode: p.name.split("·")[0].trim() || p.name });
      // 白名单只取前台公开的文字；不将价格、库存、订单或账号等信息写进向量库。
      const specs = (p.serviceSpecs ?? {}) as Record<string, unknown>;
      for (const [key, title, fields] of groups) {
        const lines: string[] = [];
        for (const field of fields) {
          const value = specs[field];
          if (typeof value === "string" && value.trim()) lines.push(field + "：" + value.trim());
        }
        if (key === "scope") {
          if (Array.isArray(p.descriptionLines))
            for (const line of p.descriptionLines)
              if (typeof line === "string" && line.trim()) lines.push(line.trim());
          if (Array.isArray(p.notices))
            for (const notice of p.notices) {
              const line = (notice as { text?: unknown } | null)?.text;
              if (typeof line === "string" && line.trim()) lines.push(line.trim());
            }
        }
        if (lines.length)
          docs.push({
            id: p.id + "-" + key,
            title: name + " · " + title,
            content: [name, ...lines].join("\n"),
            tags: [p.id, p.category.gamePlatform, key],
            source,
            updatedAt: 0
          });
      }
    }
    const digest = createHash("sha256")
      .update(
        JSON.stringify([
          docs,
          process.env.AGENT_EMBEDDING_MODEL,
          process.env.AGENT_EMBEDDING_DIMENSIONS
        ])
      )
      .digest("hex");
    return { docs, scopes, digest, rules };
  }

  private state() {
    return this.db.agentSync.findUnique({ where: { id } });
  }
  async list() {
    const [{ docs, digest, rules }, state] = await Promise.all([this.snapshot(), this.state()]);
    return {
      rules: rules.sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime()),
      products: docs.filter((d) => d.source.startsWith("product:")),
      enabled: !!state,
      pending: state?.digest !== digest,
      error: state?.error,
      publishedAt: state?.publishedAt
    };
  }

  async change(actor: string, body: unknown) {
    if (!body || typeof body !== "object") throw new BadRequestException("请填写知识内容");
    const b = body as Record<string, unknown>;
    if (b.action === "seed") {
      // 示例仅作为草稿。重复加载不得覆盖运营人员改过的内容。
      const examples = (await catalog()).filter(
        (d) => d.source === "manual:public" && d.id.startsWith("guide-")
      );
      return this.db.agentRule.createMany({
        data: examples.map((d) => ({
          id: d.id,
          title: d.title,
          content: d.content,
          editor: actor,
          enabled: false
        })),
        skipDuplicates: true
      });
    }
    const where =
      typeof b.id === "string" &&
      b.id &&
      typeof b.revision === "number" &&
      Number.isSafeInteger(b.revision)
        ? { id: b.id, revision: b.revision }
        : null;
    if (b.action === "delete" && where) {
      if (!(await this.db.agentRule.deleteMany({ where })).count)
        throw new ConflictException("条目已变更，请刷新");
      return { count: 1 };
    }
    if (
      b.action !== "save" ||
      typeof b.enabled !== "boolean" ||
      typeof b.title !== "string" ||
      typeof b.content !== "string" ||
      !b.title.trim() ||
      b.title.length > 120 ||
      !b.content.trim() ||
      b.content.length > 8000 ||
      (b.title + b.content).includes(String.fromCharCode(0))
    )
      throw new BadRequestException("请检查标题及正文长度");
    const data = {
      title: b.title.trim(),
      content: b.content.trim(),
      enabled: b.enabled,
      editor: actor
    };
    if (b.id === undefined)
      await this.db.agentRule.create({ data: { ...data, id: "manual-" + randomUUID() } });
    else if (
      !where ||
      !(
        await this.db.agentRule.updateMany({ where, data: { ...data, revision: { increment: 1 } } })
      ).count
    )
      throw new ConflictException("条目已变更，请刷新");
    return { count: 1 };
  }

  async tick() {
    if (this.working) return;
    const state = await this.state();
    if (!state || (state.retryAt && state.retryAt.getTime() > Date.now())) return;
    if (state.digest !== (await this.snapshot()).digest || state.error)
      await this.publish().catch(() => undefined);
  }

  async publish() {
    if (this.working) return { busy: true };
    this.working = true;
    try {
      await this.db.agentSync.upsert({ where: { id }, create: { id }, update: {} });
      let digest = "";
      return await publishCatalog(
        async () => {
          const current = await this.snapshot();
          digest = current.digest;
          return current.docs;
        },
        async () => {
          // PostgreSQL 提交成功后才记录版本。断电或跨库写入失败时下一轮可安全重试。
          await this.db.agentSync.update({
            where: { id },
            data: { digest, publishedAt: new Date(), error: "", retryAt: null }
          });
        }
      );
    } catch (error) {
      await this.db.agentSync.update({
        where: { id },
        data: {
          error: "同步失败，请检查向量服务、数据库权限与额度。5 分钟后重试。",
          retryAt: new Date(Date.now() + 300000)
        }
      });
      throw error;
    } finally {
      this.working = false;
    }
  }

  async current() {
    const state = await this.state();
    if (!state) return undefined;
    const snapshot = await this.snapshot();
    return snapshot.digest === state.digest ? snapshot.scopes : null;
  }
}
