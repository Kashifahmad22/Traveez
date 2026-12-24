import { Module } from "@nestjs/common";
import {
  EmployeePerformanceController,
  EmployeePerformanceListController,
} from "./performance.controller";
import { PerformanceService } from "./performance.service";

@Module({
  controllers: [EmployeePerformanceController, EmployeePerformanceListController],
  providers: [PerformanceService],
})
// eslint-disable-next-line @typescript-eslint/no-extraneous-class
export class ReportsModule {}
