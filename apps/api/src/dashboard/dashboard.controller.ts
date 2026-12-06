import { Controller, Get, Inject } from "@nestjs/common";
import type { DashboardSummary } from "@ghar/contracts";
import { Requires } from "../access/decorators";
import type { RequestAuth } from "../access/principal.service";
import { Auth } from "../access/request-auth.decorator";
import { DashboardService } from "./dashboard.service";

/** Read-only. The principal comes from the session; no ids or scopes are accepted from the client. */
@Controller("dashboard")
export class DashboardController {
  constructor(@Inject(DashboardService) private readonly dashboard: DashboardService) {}

  @Get("summary")
  @Requires("dashboard.view")
  summary(@Auth() a: RequestAuth): Promise<DashboardSummary> {
    return this.dashboard.summary(a.principal);
  }
}
