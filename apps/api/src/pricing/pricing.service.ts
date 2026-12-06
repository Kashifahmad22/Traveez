/**
 * POST /pricing/preview: resolves rules and rates, runs the pure engine and returns a costing view.
 * NON-PERSISTENT: this path only reads (no create/update/delete, no audit row).
 *
 * Authorization (D-054): the route needs quotations.create (guard) AND sensitive.supplier_costs
 * (checked here, because the request itself carries supplier costs). The audience is chosen ONLY
 * from the caller's sensitive keys, never from the request:
 *   - with sensitive.margins: full costing view (costs, selling side, markup, margin);
 *   - without: supplier-cost view — the cost side only, because any selling-side figure next to
 *     landed cost reveals the margin exactly.
 */
import { Inject, Injectable } from "@nestjs/common";
import type {
  CostingWithMarginsPricingView,
  PricingPreviewRequest,
  SupplierCostPricingView,
} from "@ghar/contracts";
import { MoneyError } from "@ghar/money";
import { hasSensitive, type Principal } from "../access/access-core";
import { InvalidInputException, PermissionDeniedException } from "../access/exceptions";
import { FinancialSettingsService } from "../pricing-data/finance-data.service";
import { PricingDataResolver } from "../pricing-data/resolver.service";
import { calculate, PricingError } from "./engine";
import { buildSnapshot } from "./snapshot";
import { toCostingWithMarginsView, toSupplierCostView } from "./views";

@Injectable()
export class PricingService {
  constructor(
    @Inject(PricingDataResolver) private readonly resolver: PricingDataResolver,
    @Inject(FinancialSettingsService) private readonly settings: FinancialSettingsService,
  ) {}

  async preview(
    p: Principal,
    req: PricingPreviewRequest,
  ): Promise<SupplierCostPricingView | CostingWithMarginsPricingView> {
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
        gstRegistrationId: resolved.gstRegistrationId,
        customerStateCode: resolved.engine.customerStateCode,
        tcs: resolved.tcs,
        result,
        extraRules: resolved.extraRules,
        request: req,
      });
      return hasSensitive(p, "sensitive.margins")
        ? toCostingWithMarginsView(result, resolved.tcs, snapshot)
        : toSupplierCostView(result, snapshot);
    } catch (e) {
      if (e instanceof PricingError)
        throw new InvalidInputException([{ path: e.path, code: e.code, message: e.message }]);
      if (e instanceof MoneyError)
        throw new InvalidInputException([
          e.code === "amount_out_of_range"
            ? {
                path: "lines",
                code: "amount_out_of_range",
                message: "An amount exceeds the supported range",
              }
            : { path: "fx", code: "invalid_rate", message: e.message },
        ]);
      throw e;
    }
  }
}
