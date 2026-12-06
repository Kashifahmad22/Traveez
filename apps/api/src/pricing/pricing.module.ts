import { Module } from "@nestjs/common";
import { PricingDataModule } from "../pricing-data/pricing-data.module";
import { PricingController } from "./pricing.controller";
import { PricingService } from "./pricing.service";

@Module({
  imports: [PricingDataModule],
  controllers: [PricingController],
  providers: [PricingService],
})
// eslint-disable-next-line @typescript-eslint/no-extraneous-class -- Nest module marker
export class PricingModule {}
