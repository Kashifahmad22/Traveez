import { Module } from "@nestjs/common";
import { CustomerCoreModule } from "../customers/customer-core.module";
import { ActivityWriter } from "./activity-writer";
import { TimelineController } from "./timeline.controller";
import { TimelineService } from "./timeline.service";

/** Customer 360 timeline: the event writer (used by CRM mutations) and the read endpoint. */
@Module({
  imports: [CustomerCoreModule],
  controllers: [TimelineController],
  providers: [ActivityWriter, TimelineService],
  exports: [ActivityWriter],
})
// eslint-disable-next-line @typescript-eslint/no-extraneous-class -- Nest module, decorated class
export class ActivityModule {}
