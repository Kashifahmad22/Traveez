import { Module } from "@nestjs/common";
import { DirectoryController } from "./directory.controller";
import { DirectoryService } from "./directory.service";
import { EmployeesController } from "./employees.controller";
import { EmployeesService } from "./employees.service";

@Module({
  controllers: [EmployeesController, DirectoryController],
  providers: [EmployeesService, DirectoryService],
  exports: [EmployeesService],
})
// eslint-disable-next-line @typescript-eslint/no-extraneous-class
export class EmployeesModule {}
