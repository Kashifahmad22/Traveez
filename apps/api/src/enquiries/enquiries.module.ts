import { Module } from "@nestjs/common";
import { ActivityModule } from "../activity/activity.module";
import { CrmManagementModule } from "../crm-management/crm-management.module";
import { CrmModule } from "../crm/crm.module";
import { CustomerCoreModule } from "../customers/customer-core.module";
import { EnquiriesCoreModule } from "./enquiries-core.module";
import { EnquiriesController } from "./enquiries.controller";
import { EnquiriesService } from "./enquiries.service";
import { EnquiryOwnerCandidatesService } from "./enquiry-owner-candidates.service";

/**
 * CRM-4-BE: enquiries of a customer (D-072), with their owner pickers, timeline and notes. Notes and
 * timeline reuse the CRM-3 services (NotesService, TimelineService).
 */
@Module({
  imports: [
    CustomerCoreModule,
    EnquiriesCoreModule,
    ActivityModule,
    CrmModule,
    CrmManagementModule,
  ],
  controllers: [EnquiriesController],
  providers: [EnquiriesService, EnquiryOwnerCandidatesService],
  exports: [EnquiriesService],
})
// eslint-disable-next-line @typescript-eslint/no-extraneous-class -- Nest module, decorated class
export class EnquiriesModule {}
