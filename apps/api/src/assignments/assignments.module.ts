import { Module } from "@nestjs/common";
import { BookingsCoreModule } from "../bookings/bookings-core.module";
import { CustomerCoreModule } from "../customers/customer-core.module";
import { EnquiriesCoreModule } from "../enquiries/enquiries-core.module";
import { EmployeesModule } from "../employees/employees.module";
import { AssignmentsController } from "./assignments.controller";
import { AssignmentsService } from "./assignments.service";

@Module({
  imports: [EmployeesModule, CustomerCoreModule, EnquiriesCoreModule, BookingsCoreModule],
  controllers: [AssignmentsController],
  providers: [AssignmentsService],
  exports: [AssignmentsService],
})
// eslint-disable-next-line @typescript-eslint/no-extraneous-class
export class AssignmentsModule {}
