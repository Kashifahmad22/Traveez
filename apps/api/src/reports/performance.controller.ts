import { Controller, Get, Inject, Param, Query } from "@nestjs/common";
import {
  type EmployeePerformance,
  type EmployeePerformanceList,
  type PerformanceQuery,
  performanceQuerySchema,
} from "@ghar/contracts";
import { Requires } from "../access/decorators";
import type { RequestAuth } from "../access/principal.service";
import { Auth } from "../access/request-auth.decorator";
import { ZodPipe } from "../common/zod.pipe";
import { uuidParam } from "../common/uuid.pipe";
import { PerformanceService } from "./performance.service";

/** GET /employees/:id/performance (AC-16): record scope decides the 404, the guard decides the 403. */
@Controller("employees")
export class EmployeePerformanceController {
  constructor(@Inject(PerformanceService) private readonly performance: PerformanceService) {}

  @Get(":id/performance")
  @Requires("reports.view")
  single(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Query(ZodPipe(performanceQuerySchema)) q: PerformanceQuery,
  ): Promise<EmployeePerformance> {
    return this.performance.single(a.principal, id, q);
  }
}

/** GET /reports/employee-performance: the rows of every employee in the caller's reports.view scope. */
@Controller("reports")
export class EmployeePerformanceListController {
  constructor(@Inject(PerformanceService) private readonly performance: PerformanceService) {}

  @Get("employee-performance")
  @Requires("reports.view")
  list(
    @Auth() a: RequestAuth,
    @Query(ZodPipe(performanceQuerySchema)) q: PerformanceQuery,
  ): Promise<EmployeePerformanceList> {
    return this.performance.list(a.principal, q);
  }
}
