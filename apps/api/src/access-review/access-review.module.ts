import { Module } from "@nestjs/common";
import { AssignmentsModule } from "../assignments/assignments.module";
import { EmployeesModule } from "../employees/employees.module";
import { AccessReviewController } from "./access-review.controller";
import { AccessReviewService } from "./access-review.service";

@Module({
  imports: [EmployeesModule, AssignmentsModule],
  controllers: [AccessReviewController],
  providers: [AccessReviewService],
})
// eslint-disable-next-line @typescript-eslint/no-extraneous-class
export class AccessReviewModule {}
