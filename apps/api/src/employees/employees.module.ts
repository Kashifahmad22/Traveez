import { Module } from "@nestjs/common";
import { EmployeesController } from "./employees.controller";
import { EmployeesService } from "./employees.service";

@Module({ controllers: [EmployeesController], providers: [EmployeesService] })
// eslint-disable-next-line @typescript-eslint/no-extraneous-class
export class EmployeesModule {}
