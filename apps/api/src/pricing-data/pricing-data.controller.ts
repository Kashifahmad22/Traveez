import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
} from "@nestjs/common";
import type { Request } from "express";
import {
  approveTaxRuleRequestSchema,
  createExchangeRateRequestSchema,
  createGstRegistrationRequestSchema,
  createTaxRuleRequestSchema,
  endGstRegistrationRequestSchema,
  exchangeRateListQuerySchema,
  retireTaxRuleRequestSchema,
  setRegistrationAddressRequestSchema,
  submitTaxRuleRequestSchema,
  taxRuleListQuerySchema,
  updateFinancialSettingsRequestSchema,
  updateTaxRuleRequestSchema,
} from "@ghar/contracts";
import type { z } from "zod";
import { OwnerOnly, Requires } from "../access/decorators";
import type { RequestAuth } from "../access/principal.service";
import { Auth } from "../access/request-auth.decorator";
import { requestMeta } from "../common/request-meta";
import { uuidParam } from "../common/uuid.pipe";
import { ZodPipe } from "../common/zod.pipe";
import {
  ExchangeRatesService,
  FinancialSettingsService,
  GstRegistrationsService,
} from "./finance-data.service";
import { TaxRulesService } from "./tax-rules.service";

@Controller()
export class PricingDataController {
  constructor(
    @Inject(TaxRulesService) private readonly rules: TaxRulesService,
    @Inject(ExchangeRatesService) private readonly rates: ExchangeRatesService,
    @Inject(GstRegistrationsService) private readonly registrations: GstRegistrationsService,
    @Inject(FinancialSettingsService) private readonly settings: FinancialSettingsService,
  ) {}

  // ---- tax rules ----
  @Get("tax-rules")
  @Requires("gst.view")
  listRules(
    @Auth() a: RequestAuth,
    @Query(ZodPipe(taxRuleListQuerySchema)) q: z.output<typeof taxRuleListQuerySchema>,
  ) {
    return this.rules.list(a.principal, q);
  }

  @Get("tax-rules/:id")
  @Requires("gst.view")
  getRule(@Auth() a: RequestAuth, @Param("id", uuidParam) id: string) {
    return this.rules.get(a.principal, id);
  }

  @Post("tax-rules")
  @Requires("gst.edit")
  createRule(
    @Auth() a: RequestAuth,
    @Body(ZodPipe(createTaxRuleRequestSchema)) b: z.output<typeof createTaxRuleRequestSchema>,
    @Req() req: Request,
  ) {
    return this.rules.create(a.principal, b, requestMeta(req));
  }

  /** Drafts only (full replacement). */
  @Patch("tax-rules/:id")
  @Requires("gst.edit")
  updateRule(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(updateTaxRuleRequestSchema)) b: z.output<typeof updateTaxRuleRequestSchema>,
    @Req() req: Request,
  ) {
    return this.rules.update(a.principal, id, b, requestMeta(req));
  }

  @Post("tax-rules/:id/submit")
  @HttpCode(200)
  @Requires("gst.edit")
  submitRule(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(submitTaxRuleRequestSchema)) b: z.output<typeof submitTaxRuleRequestSchema>,
    @Req() req: Request,
  ) {
    return this.rules.submit(a.principal, id, b.reason, requestMeta(req));
  }

  /** Owner records the CA's approval. The system does not verify CA credentials. */
  @Post("tax-rules/:id/approve")
  @HttpCode(200)
  @OwnerOnly()
  approveRule(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(approveTaxRuleRequestSchema)) b: z.output<typeof approveTaxRuleRequestSchema>,
    @Req() req: Request,
  ) {
    return this.rules.approve(a.principal, id, b, requestMeta(req));
  }

  @Post("tax-rules/:id/retire")
  @HttpCode(200)
  @OwnerOnly()
  retireRule(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(retireTaxRuleRequestSchema)) b: z.output<typeof retireTaxRuleRequestSchema>,
    @Req() req: Request,
  ) {
    return this.rules.retire(a.principal, id, b, requestMeta(req));
  }

  // ---- exchange rates (append-only) ----
  @Get("exchange-rates")
  @Requires("finance.view")
  listRates(
    @Auth() a: RequestAuth,
    @Query(ZodPipe(exchangeRateListQuerySchema)) q: z.output<typeof exchangeRateListQuerySchema>,
  ) {
    return this.rates.list(a.principal, q);
  }

  @Post("exchange-rates")
  @Requires("finance.create")
  createRate(
    @Auth() a: RequestAuth,
    @Body(ZodPipe(createExchangeRateRequestSchema))
    b: z.output<typeof createExchangeRateRequestSchema>,
    @Req() req: Request,
  ) {
    return this.rates.create(a.principal, b, requestMeta(req));
  }

  // ---- GST registrations ----
  @Get("gst-registrations")
  @Requires("gst.view")
  listRegistrations(@Auth() a: RequestAuth) {
    return this.registrations.list(a.principal);
  }

  @Post("gst-registrations")
  @Requires("gst.edit")
  createRegistration(
    @Auth() a: RequestAuth,
    @Body(ZodPipe(createGstRegistrationRequestSchema))
    b: z.output<typeof createGstRegistrationRequestSchema>,
    @Req() req: Request,
  ) {
    return this.registrations.create(a.principal, b, requestMeta(req));
  }

  /** Ends an open-ended registration once; registrations are never deleted or rewritten. */
  @Post("gst-registrations/:id/end")
  @HttpCode(200)
  @Requires("gst.edit")
  endRegistration(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(endGstRegistrationRequestSchema))
    b: z.output<typeof endGstRegistrationRequestSchema>,
    @Req() req: Request,
  ) {
    return this.registrations.end(a.principal, id, b, requestMeta(req));
  }

  /** Appends the registration's address (append-only history; the latest one is used on invoices). */
  @Put("gst-registrations/:id/address")
  @Requires("gst.edit")
  setRegistrationAddress(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(setRegistrationAddressRequestSchema))
    b: z.output<typeof setRegistrationAddressRequestSchema>,
    @Req() req: Request,
  ) {
    return this.registrations.setAddress(a.principal, id, b, requestMeta(req));
  }

  // ---- financial settings ----
  @Get("financial-settings")
  @Requires("settings.view")
  getSettings(@Auth() a: RequestAuth) {
    return this.settings.get(a.principal);
  }

  /** marginFloorBps additionally needs sensitive.margins (service). */
  @Put("financial-settings")
  @Requires("settings.edit")
  updateSettings(
    @Auth() a: RequestAuth,
    @Body(ZodPipe(updateFinancialSettingsRequestSchema))
    b: z.output<typeof updateFinancialSettingsRequestSchema>,
    @Req() req: Request,
  ) {
    return this.settings.update(a.principal, b, requestMeta(req));
  }
}
