import { Module } from "@nestjs/common";
import { CustomerCoreModule } from "../customers/customer-core.module";
import { EnquiriesCoreModule } from "../enquiries/enquiries-core.module";
import { ItinerariesModule } from "../itineraries/itineraries.module";
import { PricingDataModule } from "../pricing-data/pricing-data.module";
import { QuotationAccessService } from "./quotation-access.service";
import { QuotationDocumentsService } from "./quotation-documents.service";
import { QuotationPdfRenderer } from "./quotation-pdf-renderer";
import { QuotationsController } from "./quotations.controller";
import { QuotationsService } from "./quotations.service";

/**
 * QUO-001-BE: quotation engine (D-076). One quotation per itinerary option, numbered versions, pricing
 * on the ORC-005 engine (PricingDataModule), cost audiences by sensitive key, immutable finalised versions.
 */
@Module({
  imports: [EnquiriesCoreModule, ItinerariesModule, PricingDataModule, CustomerCoreModule],
  controllers: [QuotationsController],
  providers: [
    QuotationAccessService,
    QuotationDocumentsService,
    QuotationPdfRenderer,
    QuotationsService,
  ],
  exports: [QuotationAccessService, QuotationPdfRenderer],
})
// eslint-disable-next-line @typescript-eslint/no-extraneous-class -- Nest module, decorated class
export class QuotationsModule {}
