import { Module } from "@nestjs/common";
import { BusinessSummaryController } from "./business-summary.controller";
import { BusinessSummaryService } from "./business-summary.service";
import {
  EmployeePerformanceController,
  EmployeePerformanceListController,
} from "./performance.controller";
import { PerformanceService } from "./performance.service";

@Module({
  controllers: [
    EmployeePerformanceController,
    EmployeePerformanceListController,
    BusinessSummaryController,
  ],
  providers: [PerformanceService, BusinessSummaryService],
})
// eslint-disable-next-line @typescript-eslint/no-extraneous-class
export class ReportsModule {}
