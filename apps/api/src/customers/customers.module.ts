import { Module } from "@nestjs/common";
import { ActivityModule } from "../activity/activity.module";
import { AssignmentsModule } from "../assignments/assignments.module";
import { CrmManagementModule } from "../crm-management/crm-management.module";
import {
  CustomerAccessRequestsController,
  CustomerLookupController,
} from "./customer-access-requests.controller";
import { CustomerAccessRequestsService } from "./customer-access-requests.service";
import { CustomerCoreModule } from "./customer-core.module";
import { CustomerLookupService } from "./customer-lookup.service";
import { CustomersController } from "./customers.controller";
import { CustomersService } from "./customers.service";
import { OwnerCandidatesController } from "./owner-candidates.controller";
import { OwnerCandidatesService } from "./owner-candidates.service";

@Module({
  imports: [CustomerCoreModule, AssignmentsModule, ActivityModule, CrmManagementModule],
  // Literal paths first: GET /customers/lookup and /customers/owner-candidates must be registered
  // before /customers/:id.
  controllers: [
    CustomerLookupController,
    OwnerCandidatesController,
    CustomersController,
    CustomerAccessRequestsController,
  ],
  providers: [
    CustomersService,
    CustomerLookupService,
    CustomerAccessRequestsService,
    OwnerCandidatesService,
  ],
  exports: [CustomersService],
})
// eslint-disable-next-line @typescript-eslint/no-extraneous-class -- Nest module, decorated class
export class CustomersModule {}
