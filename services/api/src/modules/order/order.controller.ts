import { DeskGuard } from "./desk";
import { Body, Controller, Get, Param, Post, Query, Req, UseGuards } from "@nestjs/common";
import { AdminAuthGuard } from "../auth/admin-auth.guard";
import { AdminPermissionGuard } from "../auth/admin-permission.guard";
import { RequireAdminPermissions } from "../auth/admin-permission.decorator";
import { OrderStatus } from "./order.types";
import { OrderService } from "./order.service";

@Controller("orders")
@UseGuards(AdminAuthGuard, AdminPermissionGuard, DeskGuard)
export class OrderController {
  constructor(private readonly orderService: OrderService) {}

  /**
   * GET /api/orders?keyword=&status=&page=&pageSize=
   */
  @Get()
  @RequireAdminPermissions("order.read")
  async list(
    @Query("queue") queue?: string,
    @Query("keyword") keyword?: string,
    @Query("status") status?: OrderStatus,
    @Query("page") page?: string,
    @Query("pageSize") pageSize?: string
  ) {
    return this.orderService.listOrders({
      queue,
      keyword: keyword ?? "",
      status,
      page: page ? Number(page) : undefined,
      pageSize: pageSize ? Number(pageSize) : undefined
    });
  }

  /**
   * GET /api/orders/:id
   */
  @Get("dispatch-workers") @RequireAdminPermissions("order.dispatch") async workers() {
    return this.orderService.dispatchWorkers();
  }
  @Get(":id/evidence/:index") @RequireAdminPermissions("order.read") proof(
    @Param("id") id: string,
    @Param("index") index: string
  ) {
    return this.orderService.evidence(id, index, null);
  }
  @Post(":id/dispute-result") @RequireAdminPermissions("order.dispatch") settle(
    @Param("id") id: string,
    @Body() body: Record<string, unknown>
  ) {
    return this.orderService.settleDispute(id, body?.result);
  }
  @Get(":id")
  @RequireAdminPermissions("order.read")
  async detail(@Param("id") id: string) {
    return this.orderService.getOrder(id);
  }

  /**
   * 核对原退款单状态，不发起退款。
   */
  @Post(":id/refund/query")
  @RequireAdminPermissions("order.write")
  queryRefund(@Param("id") id: string) {
    return this.orderService.approveRefundAdmin(id, "query");
  }

  @Post(":id/refund/retry")
  @RequireAdminPermissions("order.write")
  retryRefund(@Param("id") id: string) {
    return this.orderService.approveRefundAdmin(id, "retry");
  }

  @Post(":id/refund/approve")
  @RequireAdminPermissions("order.write")
  async approveRefund(@Req() req: { adminAuth: { sub: string } }, @Param("id") id: string) {
    return this.orderService.approveRefundAdmin(id, "approve", req.adminAuth.sub);
  }

  /**
   * POST /api/orders/:id/refund/reject  驳回退款申请
   */
  @Post(":id/refund/reject")
  @RequireAdminPermissions("order.write")
  async rejectRefund(@Req() req: { adminAuth: { sub: string } }, @Param("id") id: string) {
    return this.orderService.rejectRefundAdmin(id, true, req.adminAuth.sub);
  }

  /**
   * POST /api/orders/:id/cancel  取消未支付订单
   */
  @Post(":id/cancel")
  @RequireAdminPermissions("order.write")
  async cancel(@Param("id") id: string) {
    return this.orderService.cancelOrderAdmin(id);
  }

  /** 客服回复投诉并办结。 */
  @Post(":id/resolve") @RequireAdminPermissions("order.dispatch") async resolve(
    @Param("id") id: string,
    @Body() body: { result: string }
  ) {
    return this.orderService.resolveComplaint(id, body?.result);
  }
  @Post(":id/assign")
  @RequireAdminPermissions("order.dispatch")
  async assign(
    @Req() req: { adminAuth: { sub: string } },
    @Param("id") id: string,
    @Body() body: { workerId?: string; revision: string }
  ) {
    return this.orderService.assignOrderToWorker(
      id,
      body?.workerId ?? "",
      body?.revision,
      req.adminAuth.sub
    );
  }

  /**
   * POST /api/orders/:id/unassign  撤销指派
   */
  @Post(":id/unassign")
  @RequireAdminPermissions("order.dispatch")
  async unassign(
    @Req() req: { adminAuth: { sub: string } },
    @Param("id") id: string,
    @Body() body: { revision: string }
  ) {
    return this.orderService.unassignOrder(id, body?.revision, req.adminAuth.sub);
  }
}
