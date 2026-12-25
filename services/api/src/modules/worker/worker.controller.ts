import { Body, Controller, Get, Param, Patch, Query, UseGuards } from "@nestjs/common";
import { AdminAuthGuard } from "../auth/admin-auth.guard";
import { AdminPermissionGuard } from "../auth/admin-permission.guard";
import { RequireAdminPermissions } from "../auth/admin-permission.decorator";
import { type WorkerJoinStatus, type WorkerStatus } from "./worker.types";
import { WorkerService } from "./worker.service";

@Controller()
@UseGuards(AdminAuthGuard, AdminPermissionGuard)
export class WorkerAdminController {
  constructor(private readonly workerService: WorkerService) {}

  /**
   * GET /api/worker-applications
   */
  @Get("worker-applications")
  @RequireAdminPermissions("worker.audit")
  async listApplications(
    @Query("keyword") keyword?: string,
    @Query("status") status?: WorkerJoinStatus,
    @Query("page") page?: string,
    @Query("pageSize") pageSize?: string
  ) {
    return this.workerService.listApplications({
      keyword: keyword ?? "",
      status,
      page: page ? Number(page) : undefined,
      pageSize: pageSize ? Number(pageSize) : undefined
    });
  }

  /**
   * PATCH /api/worker-applications/:id/audit
   */
  @Patch("worker-applications/:id/audit")
  @RequireAdminPermissions("worker.audit")
  async auditApplication(
    @Param("id") id: string,
    @Body() body: { action: "approve" | "reject"; grade?: string; rejectReason?: string }
  ) {
    return this.workerService.auditApplication({
      id,
      action: body?.action,
      grade: body?.grade,
      rejectReason: body?.rejectReason
    });
  }

  /**
   * 修改打手档位，已接单的抽成不变。
   */
  @Patch("workers/:id/grade")
  @RequireAdminPermissions("worker.audit")
  grade(@Param("id") id: string, @Body() body: { grade: string }) {
    return this.workerService.setGrade(id, body?.grade);
  }
  @Get("workers")
  @RequireAdminPermissions("worker.read")
  async listWorkers(
    @Query("keyword") keyword?: string,
    @Query("joinStatus") joinStatus?: WorkerJoinStatus,
    @Query("status") status?: WorkerStatus,
    @Query("page") page?: string,
    @Query("pageSize") pageSize?: string
  ) {
    return this.workerService.listWorkers({
      keyword: keyword ?? "",
      joinStatus,
      status,
      page: page ? Number(page) : undefined,
      pageSize: pageSize ? Number(pageSize) : undefined
    });
  }

  /**
   * GET /api/workers/:id
   */
  @Get("workers/:id/services")
  @RequireAdminPermissions("worker.audit")
  options(@Param("id") id: string) {
    return this.workerService.serviceOptions(id);
  }
  @Patch("workers/:id/services")
  @RequireAdminPermissions("worker.audit")
  async setServices(@Param("id") id: string, @Body() body: { productIds?: string[] }) {
    if (!Array.isArray(body?.productIds))
      return { code: 400, message: "请核对商品列表", data: null };
    const result = await this.workerService.updateWorkerDetails(id, {
      productIds: body.productIds
    });
    return { ...result, data: result.code === 0 ? { success: true } : null };
  }
  @Get("workers/:id")
  @RequireAdminPermissions("worker.read")
  async getWorker(@Param("id") id: string) {
    return this.workerService.getWorker(id);
  }

  /**
   * PATCH /api/workers/:id  修改身份证信息 / 现居住地信息（留底）
   */
  @Patch("workers/:id")
  @RequireAdminPermissions("worker.write")
  async updateWorker(
    @Param("id") id: string,
    @Body()
    body: {
      idNo?: string;
      workerNickname?: string;
      workerAvatar?: string;
      bio?: string;
      productIds?: string[];
      maps?: string;
      skills?: string;
      voice?: string;
      experience?: string;
      album?: string[];
      address?: string;
      idCardFrontUrl?: string;
      idCardBackUrl?: string;
    }
  ) {
    return this.workerService.updateWorkerDetails(id, body ?? {});
  }

  /**
   * PATCH /api/workers/:id/disable
   */
  @Patch("workers/:id/disable")
  @RequireAdminPermissions("worker.write")
  async disableWorker(@Param("id") id: string) {
    return this.workerService.toggleWorkerStatus({ id, status: "disabled" });
  }

  /**
   * PATCH /api/workers/:id/enable
   */
  @Patch("workers/:id/enable")
  @RequireAdminPermissions("worker.write")
  async enableWorker(@Param("id") id: string) {
    return this.workerService.toggleWorkerStatus({ id, status: "active" });
  }
}
