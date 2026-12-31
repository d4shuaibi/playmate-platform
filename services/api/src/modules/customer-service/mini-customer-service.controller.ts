import { Controller, Get } from "@nestjs/common";
import { CustomerServiceService } from "./customer-service.service";
import { Body, Post, Req, UnauthorizedException, UseGuards } from "@nestjs/common";
import type { Request } from "express";
import { MiniAuthGuard } from "../auth/mini-auth.guard";
import type { MiniAccessPayload } from "../auth/mini-auth.guard";
import { AgentCustomerService } from "./agent-customer.service";

type RequestWithMini = Request & { miniAuth?: MiniAccessPayload };

/**
 * 小程序公开接口（无需登录）：启用状态的客服资料与二维码。
 * GET /api/mini/customer-service/agents
 */
@Controller("mini/customer-service")
export class MiniCustomerServiceController {
  constructor(
    private readonly customerServiceService: CustomerServiceService,
    private readonly agentCustomer: AgentCustomerService
  ) {}

  @Get("agents")
  async listAgentsForMini() {
    return this.customerServiceService.listAgentsForMini();
  }

  @Post("chat")
  @UseGuards(MiniAuthGuard)
  async chat(@Req() req: RequestWithMini, @Body() body: unknown) {
    if (!req.miniAuth?.sub) throw new UnauthorizedException();
    return {
      code: 0,
      message: "ok",
      data: await this.agentCustomer.answer(req.miniAuth.sub, body)
    };
  }
}
