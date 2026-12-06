import { Module } from "@nestjs/common";
import { AssignmentsModule } from "../assignments/assignments.module";
import {
  CustomerAccessRequestsController,
  CustomerLookupController,
} from "./customer-access-requests.controller";
import { CustomerAccessRequestsService } from "./customer-access-requests.service";
import { CustomerCoreModule } from "./customer-core.module";
import { CustomerLookupService } from "./customer-lookup.service";
import { CustomersController } from "./customers.controller";
import { CustomersService } from "./customers.service";

@Module({
  imports: [CustomerCoreModule, AssignmentsModule],
  // CustomerLookupController first: GET /customers/lookup must be registered before /customers/:id.
  controllers: [CustomerLookupController, CustomersController, CustomerAccessRequestsController],
  providers: [CustomersService, CustomerLookupService, CustomerAccessRequestsService],
  exports: [CustomersService],
})
// eslint-disable-next-line @typescript-eslint/no-extraneous-class -- Nest module, decorated class
export class CustomersModule {}
