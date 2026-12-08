import { Module } from "@nestjs/common";
import { EnquiryAccessService } from "./enquiry-access.service";

/**
 * Enquiry record scope (CRM-4-BE). Shared by EnquiriesModule, the timeline, the CRM notes and the
 * assignments (ENQUIRY existence and scope checks), so every module decides enquiry visibility the
 * same way.
 */
@Module({
  providers: [EnquiryAccessService],
  exports: [EnquiryAccessService],
})
// eslint-disable-next-line @typescript-eslint/no-extraneous-class -- Nest module, decorated class
export class EnquiriesCoreModule {}
