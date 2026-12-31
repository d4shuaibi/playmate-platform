import {
  Req,
  Header,
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards
} from "@nestjs/common";
import { AdminAuthGuard } from "../auth/admin-auth.guard";
import { AdminPermissionGuard } from "../auth/admin-permission.guard";
import { RequireAdminPermissions } from "../auth/admin-permission.decorator";
import { CustomerServiceService } from "./customer-service.service";
import { AgentCustomerService } from "./agent-customer.service";

type Actor = { adminAuth?: { role: string } };
@Controller("customer-service")
@UseGuards(AdminAuthGuard, AdminPermissionGuard)
export class CustomerServiceController {
  constructor(
    private readonly customerServiceService: CustomerServiceService,
    private readonly agentCustomer: AgentCustomerService
  ) {}
  @Get("agent/connection")
  @Header("Cache-Control", "no-store")
  @RequireAdminPermissions("customer_service.write")
  async checkAgentConnection() {
    return { code: 0, message: "ok", data: await this.agentCustomer.checkConnection() };
  }

  /**
   * GET /api/customer-service/agents?keyword=&disabled=&page=&pageSize=
   * disabled: true | false（不传则不过滤）
   */
  @Get("agents")
  @RequireAdminPermissions("customer_service.read")
  async listAgents(
    @Query("keyword") keyword?: string,
    @Query("disabled") disabled?: string,
    @Query("page") page?: string,
    @Query("pageSize") pageSize?: string
  ) {
    return this.customerServiceService.listAgents({
      keyword: keyword ?? "",
      disabled: disabled === "true" ? true : disabled === "false" ? false : undefined,
      page: page ? Number(page) : undefined,
      pageSize: pageSize ? Number(pageSize) : undefined
    });
  }

  /**
   * POST /api/customer-service/agents
   * Body: { nickname, wechatId, avatarUrl, wechatQrUrl }
   */
  @Post("agents")
  @RequireAdminPermissions("customer_service.write")
  @Header("Cache-Control", "no-store")
  async createAgent(
    @Req() actor: Actor,
    @Body()
    body: {
      loginName?: string;
      resetLogin?: boolean;
      nickname?: string;
      wechatId?: string;
      avatarUrl?: string;
      wechatQrUrl?: string;
    }
  ) {
    return this.customerServiceService.createAgent(
      {
        loginName: body?.loginName,
        nickname: body?.nickname ?? "",
        wechatId: body?.wechatId ?? "",
        avatarUrl: body?.avatarUrl ?? "",
        wechatQrUrl: body?.wechatQrUrl ?? ""
      },
      actor.adminAuth?.role === "owner"
    );
  }

  /**
   * GET /api/customer-service/agents/:id
   */
  @Get("agents/:id")
  @RequireAdminPermissions("customer_service.read")
  async getAgent(@Param("id") id: string) {
    return this.customerServiceService.getAgent(id);
  }

  /**
   * PATCH /api/customer-service/agents/:id
   */
  @Patch("agents/:id")
  @RequireAdminPermissions("customer_service.write")
  @Header("Cache-Control", "no-store")
  async updateAgent(
    @Req() actor: Actor,
    @Param("id") id: string,
    @Body()
    body: {
      loginName?: string;
      resetLogin?: boolean;
      nickname?: string;
      wechatId?: string;
      avatarUrl?: string;
      wechatQrUrl?: string;
      disabled?: boolean;
    }
  ) {
    return this.customerServiceService.updateAgent(id, body, actor.adminAuth?.role === "owner");
  }

  /**
   * PATCH /api/customer-service/agents/:id/disable
   */
  @Patch("agents/:id/disable")
  @RequireAdminPermissions("customer_service.write")
  async disableAgent(
    @Param("id") id: string,
    @Req() actor: Actor,
    @Body() body?: { syncLogin?: boolean }
  ) {
    return this.customerServiceService.disableAgent(
      id,
      body?.syncLogin === true,
      actor.adminAuth?.role === "owner"
    );
  }

  /**
   * PATCH /api/customer-service/agents/:id/enable
   */
  @Patch("agents/:id/enable")
  @RequireAdminPermissions("customer_service.write")
  async enableAgent(@Param("id") id: string) {
    return this.customerServiceService.enableAgent(id);
  }
}
