import { Module } from "@nestjs/common";
import {
  ExchangeRatesService,
  FinancialSettingsService,
  GstRegistrationsService,
} from "./finance-data.service";
import { PricingDataController } from "./pricing-data.controller";
import { PricingDataResolver } from "./resolver.service";
import { TaxRulesService } from "./tax-rules.service";

@Module({
  controllers: [PricingDataController],
  providers: [
    TaxRulesService,
    ExchangeRatesService,
    GstRegistrationsService,
    FinancialSettingsService,
    PricingDataResolver,
  ],
  exports: [PricingDataResolver, FinancialSettingsService],
})
// eslint-disable-next-line @typescript-eslint/no-extraneous-class -- Nest module marker
export class PricingDataModule {}
