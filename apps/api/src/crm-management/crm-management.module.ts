import { Module } from "@nestjs/common";
import { ActivityModule } from "../activity/activity.module";
import { CustomerCoreModule } from "../customers/customer-core.module";
import { EmployeesModule } from "../employees/employees.module";
import { EnquiriesCoreModule } from "../enquiries/enquiries-core.module";
import { AssignmentHistoryService } from "./assignment-history.service";
import { CrmHandoverController } from "./crm-handover.controller";
import { CrmHandoverService } from "./crm-handover.service";

/**
 * CRM-6 (D-083): assignment history of customers and enquiries, and the leaver handover. The CSV exports
 * and the enquiry filters live in their own modules' controllers. Imported by CustomersModule and
 * EnquiriesModule (for the history routes), so it must not import them back.
 */
@Module({
  imports: [CustomerCoreModule, EnquiriesCoreModule, ActivityModule, EmployeesModule],
  controllers: [CrmHandoverController],
  providers: [AssignmentHistoryService, CrmHandoverService],
  exports: [AssignmentHistoryService],
})
// eslint-disable-next-line @typescript-eslint/no-extraneous-class -- Nest module, decorated class
export class CrmManagementModule {}
