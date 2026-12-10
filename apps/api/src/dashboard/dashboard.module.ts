import { Module } from "@nestjs/common";
import { AuditLogsModule } from "../audit-logs/audit-logs.module";
import { EnquiriesCoreModule } from "../enquiries/enquiries-core.module";
import { DashboardController } from "./dashboard.controller";
import { DashboardService } from "./dashboard.service";

@Module({
  imports: [AuditLogsModule, EnquiriesCoreModule],
  controllers: [DashboardController],
  providers: [DashboardService],
})
// eslint-disable-next-line @typescript-eslint/no-extraneous-class
export class DashboardModule {}
