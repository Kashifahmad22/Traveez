import { Module } from "@nestjs/common";
import { DepartmentsController } from "./departments.controller";
import { DepartmentsService } from "./departments.service";

@Module({ controllers: [DepartmentsController], providers: [DepartmentsService] })
// eslint-disable-next-line @typescript-eslint/no-extraneous-class
export class DepartmentsModule {}
