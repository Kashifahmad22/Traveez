import { Body, Controller, HttpCode, Inject, Post } from "@nestjs/common";
import {
  type CostingWithMarginsPricingView,
  pricingPreviewRequestSchema,
  type SupplierCostPricingView,
} from "@ghar/contracts";
import type { z } from "zod";
import { Requires } from "../access/decorators";
import type { RequestAuth } from "../access/principal.service";
import { Auth } from "../access/request-auth.decorator";
import { ZodPipe } from "../common/zod.pipe";
import { PricingService } from "./pricing.service";

@Controller("pricing")
export class PricingController {
  constructor(@Inject(PricingService) private readonly pricing: PricingService) {}

  /** Calculates without saving anything. Also requires sensitive.supplier_costs (service). */
  @Post("preview")
  @HttpCode(200)
  @Requires("quotations.create")
  preview(
    @Auth() a: RequestAuth,
    @Body(ZodPipe(pricingPreviewRequestSchema)) body: z.output<typeof pricingPreviewRequestSchema>,
  ): Promise<SupplierCostPricingView | CostingWithMarginsPricingView> {
    return this.pricing.preview(a.principal, body);
  }
}
