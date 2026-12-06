import { Module } from "@nestjs/common";
import { AuditLogsModule } from "../audit-logs/audit-logs.module";
import { DashboardController } from "./dashboard.controller";
import { DashboardService } from "./dashboard.service";

@Module({
  imports: [AuditLogsModule],
  controllers: [DashboardController],
  providers: [DashboardService],
})
// eslint-disable-next-line @typescript-eslint/no-extraneous-class
export class DashboardModule {}
