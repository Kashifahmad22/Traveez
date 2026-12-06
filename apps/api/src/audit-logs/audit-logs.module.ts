import { Module } from "@nestjs/common";
import { AuditLogsController } from "./audit-logs.controller";
import { AuditLogsService } from "./audit-logs.service";

@Module({
  controllers: [AuditLogsController],
  providers: [AuditLogsService],
  // Used by the dashboard (owner-only recent activity, BE-006).
  exports: [AuditLogsService],
})
// eslint-disable-next-line @typescript-eslint/no-extraneous-class
export class AuditLogsModule {}
