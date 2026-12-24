import { Controller, Get, Inject, Query } from "@nestjs/common";
import {
  type BusinessSummary,
  type PerformanceQuery,
  performanceQuerySchema,
} from "@ghar/contracts";
import { Requires } from "../access/decorators";
import type { RequestAuth } from "../access/principal.service";
import { Auth } from "../access/request-auth.decorator";
import { ZodPipe } from "../common/zod.pipe";
import { BusinessSummaryService } from "./business-summary.service";

/** GET /reports/business-summary (ANL-002, D-098): reports.view at department or all scope (own/assigned → 403). */
@Controller("reports")
export class BusinessSummaryController {
  constructor(@Inject(BusinessSummaryService) private readonly summary: BusinessSummaryService) {}

  @Get("business-summary")
  @Requires("reports.view")
  get(
    @Auth() a: RequestAuth,
    @Query(ZodPipe(performanceQuerySchema)) q: PerformanceQuery,
  ): Promise<BusinessSummary> {
    return this.summary.summary(a.principal, q);
  }
}
