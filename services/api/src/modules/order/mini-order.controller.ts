import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  Req,
  UnauthorizedException,
  UseGuards
} from "@nestjs/common";
import type { Request } from "express";
import { MiniAuthGuard } from "../auth/mini-auth.guard";
import type { MiniAccessPayload } from "../auth/mini-auth.guard";
import { OrderStatus } from "./order.types";
import { OrderService } from "./order.service";

type RequestWithMini = Request & { miniAuth?: MiniAccessPayload };

/**
 * 小程序订单：列表（含 Tab 统计）、创建、详情、申请退款。
 * 路径前缀：`/api/mini/orders`
 */
@Controller("mini/orders")
@UseGuards(MiniAuthGuard)
export class MiniOrderController {
  constructor(private readonly orderService: OrderService) {}

  /**
   * GET /api/mini/orders?keyword=&status=&page=&pageSize=
   */
  private uid(req: RequestWithMini) {
    if (!req.miniAuth?.sub) throw new UnauthorizedException();
    return req.miniAuth.sub;
  }
  @Get("game-account/:productId") account(
    @Req() req: RequestWithMini,
    @Param("productId") id: string
  ) {
    return this.orderService.gameAccount(this.uid(req), id);
  }
  @Post("game-account/:productId") saveAccount(
    @Req() req: RequestWithMini,
    @Param("productId") id: string,
    @Body() body: Record<string, unknown>
  ) {
    return this.orderService.gameAccount(this.uid(req), id, body);
  }
  @Post(":id/dispatch-choice") choose(
    @Req() req: RequestWithMini,
    @Param("id") id: string,
    @Body() body: Record<string, unknown>
  ) {
    return this.orderService.changeDispatch(this.uid(req), id, body);
  }
  @Post(":id/dispute") dispute(
    @Req() req: RequestWithMini,
    @Param("id") id: string,
    @Body() body: Record<string, unknown>
  ) {
    return this.orderService.dispute(this.uid(req), id, body?.reason);
  }
  @Get(":id/evidence/:index") proof(
    @Req() req: RequestWithMini,
    @Param("id") id: string,
    @Param("index") index: string
  ) {
    return this.orderService.evidence(id, index, this.uid(req));
  }
  @Get("available-workers")
  async available(
    @Query("productId") productId: string,
    @Req() req: RequestWithMini,
    @Query("after") after?: string
  ) {
    const uid = req.miniAuth?.sub;
    if (!uid) throw new UnauthorizedException();
    return this.orderService.listAvailableWorkers(
      uid,
      typeof productId === "string" ? productId : "",
      typeof after === "string" ? after : ""
    );
  }
  @Get()
  async list(
    @Req() req: RequestWithMini,
    @Query("keyword") keyword?: string,
    @Query("status") status?: OrderStatus,
    @Query("page") page?: string,
    @Query("pageSize") pageSize?: string
  ) {
    const userId = req.miniAuth?.sub;
    if (!userId) throw new UnauthorizedException();
    return this.orderService.listMiniOrders(userId, {
      keyword: keyword ?? "",
      status,
      page: page ? Number(page) : undefined,
      pageSize: pageSize ? Number(pageSize) : undefined
    });
  }

  /**
   * 老板本人提交订单评价或投诉。
   */
  @Post(":id/feedback") async feedback(
    @Req() req: RequestWithMini,
    @Param("id") id: string,
    @Body() body: Record<string, unknown>
  ) {
    const uid = req.miniAuth?.sub;
    if (!uid) throw new UnauthorizedException();
    return this.orderService.feedback(uid, id, body);
  }
  @Post()
  async create(@Req() req: RequestWithMini, @Body() body: Record<string, unknown>) {
    const userId = req.miniAuth?.sub;
    if (!userId) throw new UnauthorizedException();
    return this.orderService.createMiniOrder(userId, body, req.miniAuth?.channel === "official");
  }

  /**
   * POST /api/mini/orders/:id/wechat-prepay  微信支付 JSAPI 预下单并生成调起参数（待付款订单）
   */
  @Post(":id/wechat-prepay")
  async wechatPrepay(@Req() req: RequestWithMini, @Param("id") orderId: string) {
    const userId = req.miniAuth?.sub;
    if (!userId) throw new UnauthorizedException();
    return this.orderService.requestMiniOrderWechatPrepay(
      userId,
      orderId,
      req.miniAuth?.channel === "official"
    );
  }

  /**
   * POST /api/mini/orders/:id/sync-pay-state  支付成功后主动查单同步状态（兜底异步通知）
   */
  @Post(":id/sync-pay-state")
  async syncPayState(@Req() req: RequestWithMini, @Param("id") orderId: string) {
    const userId = req.miniAuth?.sub;
    if (!userId) throw new UnauthorizedException();
    return this.orderService.syncMiniOrderPayState(userId, orderId);
  }

  /**
   * GET /api/mini/orders/:id
   */
  @Get(":id")
  async detail(@Req() req: RequestWithMini, @Param("id") id: string) {
    const userId = req.miniAuth?.sub;
    if (!userId) throw new UnauthorizedException();
    return this.orderService.getMiniOrder(userId, id);
  }

  /**
   * POST /api/mini/orders/:id/refund
   */
  @Post(":id/refund")
  async refund(
    @Body() b: { reason?: string },
    @Req() req: RequestWithMini,
    @Param("id") id: string
  ) {
    const userId = req.miniAuth?.sub;
    if (!userId) throw new UnauthorizedException();
    return this.orderService.requestRefundMini(userId, id, b?.reason);
  }

  /**
   * POST /api/mini/orders/:id/confirm-close  老板确认结单（pendingDone → done）
   */
  @Post(":id/confirm-close")
  async confirmCloseOrder(@Req() req: RequestWithMini, @Param("id") id: string) {
    const userId = req.miniAuth?.sub;
    if (!userId) throw new UnauthorizedException();
    return this.orderService.confirmCloseOrderMini(userId, id);
  }
}
