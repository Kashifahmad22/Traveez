import { Module } from "@nestjs/common";
import { EmployeesModule } from "../employees/employees.module";
import { AssignmentsController } from "./assignments.controller";
import { AssignmentsService } from "./assignments.service";

@Module({
  imports: [EmployeesModule],
  controllers: [AssignmentsController],
  providers: [AssignmentsService],
  exports: [AssignmentsService],
})
// eslint-disable-next-line @typescript-eslint/no-extraneous-class
export class AssignmentsModule {}
