import { Module } from "@nestjs/common";
import { TaskAccessService } from "./task-access";

/**
 * Task record scope and privacy (CRM-5-BE). Shared by TasksModule and the timeline (task events are
 * visible only where the task is visible to the viewer), so every module decides task visibility the
 * same way.
 */
@Module({
  providers: [TaskAccessService],
  exports: [TaskAccessService],
})
// eslint-disable-next-line @typescript-eslint/no-extraneous-class -- Nest module, decorated class
export class TasksCoreModule {}
