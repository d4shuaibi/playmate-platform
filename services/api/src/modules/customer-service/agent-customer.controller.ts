import { AgentKnowledgeService } from "./agent-knowledge.service";
import {
  Body,
  Controller,
  Get,
  Header,
  Post,
  Req,
  UseGuards,
  ForbiddenException,
  BadRequestException,
  HttpException,
  ServiceUnavailableException
} from "@nestjs/common";
import { AdminAuthGuard } from "../auth/admin-auth.guard";
import { AdminPermissionGuard } from "../auth/admin-permission.guard";
import { RequireAdminPermissions } from "../auth/admin-permission.decorator";
import { explainProbe, inspectAgent, probeModel } from "@playmate/agent/server";
import { AgentCustomerService } from "./agent-customer.service";

type Actor = { adminAuth?: { sub: string; role: string } };
const ok = <T>(data: T) => ({ code: 0, message: "ok", data });
@Controller("customer-service/agent")
@UseGuards(AdminAuthGuard, AdminPermissionGuard)
export class AgentManagementController {
  constructor(
    private readonly agent: AgentCustomerService,
    private readonly knowledge: AgentKnowledgeService
  ) {}
  private readonly pending = new Set<string>();

  private actor(req: Actor) {
    const auth = req.adminAuth;
    if (!auth?.sub || !["owner", "admin"].includes(auth.role))
      throw new ForbiddenException("仅老板和管理员可操作");
    return "admin:" + auth.sub;
  }

  @Get("status")
  @Header("Cache-Control", "no-store")
  @RequireAdminPermissions("customer_service.write")
  async status(@Req() req: Actor) {
    this.actor(req);
    try {
      return ok(await inspectAgent());
    } catch {
      throw new ServiceUnavailableException("请检查服务端配置");
    }
  }

  @Post("probe")
  @RequireAdminPermissions("customer_service.write")
  async probe(@Req() req: Actor, @Body() body: unknown) {
    const id = this.actor(req);
    const target = (body as { target?: unknown } | null)?.target;
    if (target !== "embedding" && target !== "deepseek") throw new BadRequestException("无效模型");
    if (this.pending.has(id)) throw new HttpException("检测中，请稍候", 429);
    this.pending.add(id);
    try {
      return ok(await probeModel(target));
    } catch (error) {
      const { http, body: detail } = explainProbe(target, error);
      throw new HttpException(detail, http);
    } finally {
      this.pending.delete(id);
    }
  }

  @Get("knowledge")
  @Header("Cache-Control", "no-store")
  @RequireAdminPermissions("customer_service.write")
  async knowledgeList(@Req() req: Actor) {
    this.actor(req);
    return ok(await this.knowledge.list());
  }

  @Post("knowledge")
  @RequireAdminPermissions("customer_service.write")
  async knowledgeChange(@Req() req: Actor, @Body() body: unknown) {
    const actor = this.actor(req);
    return ok(await this.knowledge.change(actor, body));
  }

  @Post("publish")
  @RequireAdminPermissions("customer_service.write")
  async publish(@Req() req: Actor, @Body() body: unknown) {
    this.actor(req);
    if ((body as { confirm?: unknown } | null)?.confirm !== true)
      throw new BadRequestException("请确认导入");
    try {
      const result = await this.knowledge.publish();
      if (result.busy) throw new HttpException("已有导入任务，请稍后刷新", 409);
      return ok(result);
    } catch (e) {
      if (e instanceof HttpException) throw e;
      throw new ServiceUnavailableException("导入未确认，请刷新核对并检查资料、写入权限和百炼配置");
    }
  }

  @Post("preview")
  @RequireAdminPermissions("customer_service.write")
  async preview(@Req() req: Actor, @Body() body: unknown) {
    // 与顾客共用检索、商品范围校验和回答逻辑，不接触顾客的身份或订单。
    return ok(await this.agent.answer(this.actor(req), body));
  }
}
