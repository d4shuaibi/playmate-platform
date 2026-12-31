import { AgentKnowledgeService } from "./agent-knowledge.service";
import { AgentManagementController } from "./agent-customer.controller";
import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { CustomerServiceController } from "./customer-service.controller";
import { MiniCustomerServiceController } from "./mini-customer-service.controller";
import { CustomerServiceService } from "./customer-service.service";
import { AgentCustomerService } from "./agent-customer.service";

@Module({
  imports: [AuthModule],
  controllers: [
    AgentManagementController,
    CustomerServiceController,
    MiniCustomerServiceController
  ],
  providers: [AgentKnowledgeService, CustomerServiceService, AgentCustomerService],
  exports: [CustomerServiceService]
})
export class CustomerServiceModule {}
