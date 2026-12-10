import { Module } from "@nestjs/common";
import { ActivityModule } from "../activity/activity.module";
import { BookingsCoreModule } from "../bookings/bookings-core.module";
import { CustomerCoreModule } from "../customers/customer-core.module";
import { EnquiriesCoreModule } from "../enquiries/enquiries-core.module";
import { TaskAssigneesService } from "./task-assignees";
import { TasksController } from "./tasks.controller";
import { TasksCoreModule } from "./tasks-core.module";
import { TasksService } from "./tasks.service";

/** CRM-5-BE: follow-up and general tasks (D-081) with their assignee pickers and timeline events. */
@Module({
  imports: [
    CustomerCoreModule,
    EnquiriesCoreModule,
    ActivityModule,
    BookingsCoreModule,
    TasksCoreModule,
  ],
  controllers: [TasksController],
  providers: [TasksService, TaskAssigneesService],
  exports: [TasksService],
})
// eslint-disable-next-line @typescript-eslint/no-extraneous-class -- Nest module, decorated class
export class TasksModule {}
