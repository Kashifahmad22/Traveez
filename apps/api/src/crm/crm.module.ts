import { Module } from "@nestjs/common";
import { ActivityModule } from "../activity/activity.module";
import { CustomerCoreModule } from "../customers/customer-core.module";
import { EnquiriesCoreModule } from "../enquiries/enquiries-core.module";
import { InteractionsController } from "./interactions.controller";
import { InteractionsService } from "./interactions.service";
import { NotesController } from "./notes.controller";
import { NotesService } from "./notes.service";
import { PreferencesController } from "./preferences.controller";
import { PreferencesService } from "./preferences.service";
import { TravellersController } from "./travellers.controller";
import { TravellersService } from "./travellers.service";

/**
 * CRM-3-BE: travellers, customer preferences, interactions and notes (D-070). Each service runs its
 * writes in one transaction with the audit row and the ActivityEvent of the change.
 */
@Module({
  imports: [CustomerCoreModule, EnquiriesCoreModule, ActivityModule],
  controllers: [
    TravellersController,
    PreferencesController,
    InteractionsController,
    NotesController,
  ],
  providers: [TravellersService, PreferencesService, InteractionsService, NotesService],
  exports: [NotesService],
})
// eslint-disable-next-line @typescript-eslint/no-extraneous-class -- Nest module, decorated class
export class CrmModule {}
