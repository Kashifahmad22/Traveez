import { Module } from "@nestjs/common";
import { EmployeesModule } from "../employees/employees.module";
import { AccessAdminController } from "./access-admin.controller";
import { AccessAdminService } from "./access-admin.service";

@Module({
  imports: [EmployeesModule],
  controllers: [AccessAdminController],
  providers: [AccessAdminService],
})
// eslint-disable-next-line @typescript-eslint/no-extraneous-class
export class AccessAdminModule {}
