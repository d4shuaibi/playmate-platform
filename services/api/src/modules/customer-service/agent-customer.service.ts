import { AgentKnowledgeService } from "./agent-knowledge.service";
import {
  BadRequestException,
  HttpException,
  Injectable,
  OnModuleDestroy,
  ServiceUnavailableException
} from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { createCustomerServer } from "@playmate/agent/server";

@Injectable()
export class AgentCustomerService implements OnModuleDestroy {
  constructor(private readonly knowledge: AgentKnowledgeService) {}
  private server?: ReturnType<typeof createCustomerServer>;
  private active = 0;
  private readonly running = new Set<string>();
  private readonly cooldown = new Map<string, number>();

  private getServer() {
    return (this.server ??= createCustomerServer());
  }

  async answer(userId: string, body: unknown) {
    if (!body || typeof body !== "object") throw new BadRequestException("Invalid request");
    const input = body as Record<string, unknown>;
    if (typeof input.question !== "string" || !input.question.trim() || input.question.length > 200)
      throw new BadRequestException("Invalid question");
    if (
      input.productId !== undefined &&
      (typeof input.productId !== "string" || input.productId.length > 64)
    )
      throw new BadRequestException("Invalid product");
    const now = Date.now();
    for (const [id, until] of this.cooldown) if (until <= now) this.cooldown.delete(id);
    if (this.running.has(userId) || (this.cooldown.get(userId) ?? 0) > now)
      throw new HttpException("Please try again later", 429);
    if (this.active >= 8 || this.cooldown.size >= 5000)
      throw new ServiceUnavailableException("Service busy");
    this.running.add(userId);
    this.active++;
    this.cooldown.set(userId, now + 3000);
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), 30000);
    try {
      const scopes = await this.knowledge?.current();
      if (scopes === null)
        return { kind: "handoff" as const, answer: "店铺规则正在更新，请稍后再问或联系人工客服。" };
      const result = await this.getServer().answer(
        {
          question: input.question,
          productId: input.productId as string | undefined
        },
        {
          userId,
          sessionId: randomUUID(),
          callId: randomUUID(),
          role: "user",
          signal: abort.signal
        },
        scopes
      );
      if (
        result.kind === "ambiguous" ||
        result.kind === "conflict" ||
        result.kind === "invalid" ||
        result.kind === "unresolved"
      )
        this.cooldown.delete(userId);
      return result;
    } catch {
      throw new ServiceUnavailableException("Customer service unavailable");
    } finally {
      clearTimeout(timer);
      this.active--;
      this.running.delete(userId);
    }
  }

  async checkConnection() {
    try {
      return await this.getServer().checkConnection();
    } catch {
      throw new ServiceUnavailableException("Database check unavailable");
    }
  }

  async onModuleDestroy() {
    await this.server?.close();
  }
}
