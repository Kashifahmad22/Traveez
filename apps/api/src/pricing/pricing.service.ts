/**
 * POST /pricing/preview: resolves rules and rates, runs the pure engine and returns the costing
 * view. NON-PERSISTENT: this path only reads (no create/update/delete, no audit row).
 *
 * Authorization (D-054): the route needs quotations.create (guard) AND sensitive.supplier_costs
 * (checked here, because the request itself carries supplier costs). Markup and margin fields are
 * returned only with sensitive.margins.
 */
import { Inject, Injectable } from "@nestjs/common";
import type {
  CostingPricingView,
  CostingWithMarginsPricingView,
  PricingPreviewRequest,
} from "@ghar/contracts";
import { MoneyError } from "@ghar/money";
import { hasSensitive, type Principal } from "../access/access-core";
import { InvalidInputException, PermissionDeniedException } from "../access/exceptions";
import { FinancialSettingsService } from "../pricing-data/finance-data.service";
import { PricingDataResolver } from "../pricing-data/resolver.service";
import { calculate, PricingError } from "./engine";
import { buildSnapshot } from "./snapshot";
import { toCostingView, toCostingWithMarginsView } from "./views";

@Injectable()
export class PricingService {
  constructor(
    @Inject(PricingDataResolver) private readonly resolver: PricingDataResolver,
    @Inject(FinancialSettingsService) private readonly settings: FinancialSettingsService,
  ) {}

  async preview(
    p: Principal,
    req: PricingPreviewRequest,
  ): Promise<CostingPricingView | CostingWithMarginsPricingView> {
    if (!hasSensitive(p, "sensitive.supplier_costs"))
      throw new PermissionDeniedException("sensitive.supplier_costs");
    try {
      const settings = await this.settings.load(p.organizationId);
      const resolved = await this.resolver.resolve(p, req, settings);
      const result = calculate(resolved.engine);
      const snapshot = buildSnapshot({
        quoteDate: req.quoteDate,
        supplyModel: resolved.engine.supplyModel,
        agencyStateCode: resolved.engine.agencyStateCode,
        customerStateCode: resolved.engine.customerStateCode,
        result,
        extraRules: resolved.extraRules,
        request: req,
      });
      return hasSensitive(p, "sensitive.margins")
        ? toCostingWithMarginsView(result, resolved.tcs, snapshot)
        : toCostingView(result, resolved.tcs, snapshot);
    } catch (e) {
      if (e instanceof PricingError)
        throw new InvalidInputException([{ path: e.path, code: e.code, message: e.message }]);
      if (e instanceof MoneyError && e.code === "amount_out_of_range")
        throw new InvalidInputException([
          {
            path: "lines",
            code: "amount_out_of_range",
            message: "An amount exceeds the supported range",
          },
        ]);
      throw e;
    }
  }
}
