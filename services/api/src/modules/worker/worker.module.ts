import { EarningsController, FinanceController } from "./withdrawals.controller";
import { WithdrawalsService } from "./withdrawals.service";
import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { FilesModule } from "../files/files.module";
import { OrderModule } from "../order/order.module";
import { WorkerAdminController } from "./worker.controller";
import { WorkerMiniController } from "./worker.mini.controller";
import { WorkerWorkbenchMiniController } from "./worker-workbench.mini.controller";
import { WorkerIncomeMiniController } from "./worker-income.mini.controller";
import { WorkerPresenceService } from "./worker-presence.service";
import { WorkerIncomeService } from "./worker-income.service";
import { WorkerService } from "./worker.service";

@Module({
  imports: [AuthModule, OrderModule, FilesModule],
  controllers: [
    EarningsController,
    FinanceController,
    WorkerAdminController,
    WorkerMiniController,
    WorkerWorkbenchMiniController,
    WorkerIncomeMiniController
  ],
  providers: [WithdrawalsService, WorkerService, WorkerPresenceService, WorkerIncomeService],
  exports: [WorkerService]
})
export class WorkerModule {}
