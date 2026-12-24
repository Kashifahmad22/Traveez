import { type DynamicModule, Module, type ModuleMetadata } from "@nestjs/common";
import { APP_FILTER, APP_GUARD } from "@nestjs/core";
import { DiscoveryModule } from "@nestjs/core";
import { ScheduleModule } from "@nestjs/schedule";
import { LoggerModule } from "nestjs-pino";
import type { Env } from "./config/env";
import { AuthGuard } from "./access/auth.guard";
import { AccessAdminModule } from "./access-admin/access-admin.module";
import { AccessReviewModule } from "./access-review/access-review.module";
import { AssignmentsModule } from "./assignments/assignments.module";
import { BookingServicesModule } from "./booking-services/booking-services.module";
import { BookingsModule } from "./bookings/bookings.module";
import { FinanceExportsModule } from "./finance-exports/finance-exports.module";
import { InvoicesModule } from "./invoices/invoices.module";
import { PaymentsModule } from "./payments/payments.module";
import { SupplierBillsModule } from "./supplier-bills/supplier-bills.module";
import { RemindersModule } from "./reminders/reminders.module";
import { AuthModule } from "./auth/auth.module";
import { CrmModule } from "./crm/crm.module";
import { CustomersModule } from "./customers/customers.module";
import { EnquiriesModule } from "./enquiries/enquiries.module";
import { TasksModule } from "./tasks/tasks.module";
import { ItinerariesModule } from "./itineraries/itineraries.module";
import { ItineraryTemplatesModule } from "./itinerary-templates/itinerary-templates.module";
import { AuditLogsModule } from "./audit-logs/audit-logs.module";
import { DashboardModule } from "./dashboard/dashboard.module";
import { ReportsModule } from "./reports/reports.module";
import { PricingModule } from "./pricing/pricing.module";
import { PricingDataModule } from "./pricing-data/pricing-data.module";
import { QuotationsModule } from "./quotations/quotations.module";
import { SuppliersModule } from "./suppliers/suppliers.module";
import { CatalogModule } from "./catalog/catalog.module";
import { DestinationsModule } from "./destinations/destinations.module";
import { DatabaseModule } from "./db/database.module";
import { DepartmentsModule } from "./departments/departments.module";
import { EmployeesModule } from "./employees/employees.module";
import { EnvModule } from "./config/env.module";
import { RouteInventory } from "./access/route-inventory";
import { ProblemFilter } from "./common/problem.filter";
import { buildPinoHttpOptions } from "./logging/logger.config";
import { HealthModule } from "./health/health.module";
import type { DestinationStream } from "pino";

export interface AppModuleOptions {
  env: Env;
  logStream?: DestinationStream;
  /** Test-only feature modules (e.g. a controller with deliberately unguarded routes). */
  extraModules?: NonNullable<ModuleMetadata["imports"]>;
}

@Module({})
// eslint-disable-next-line @typescript-eslint/no-extraneous-class
export class AppModule {
  static register(options: AppModuleOptions): DynamicModule {
    return {
      module: AppModule,
      imports: [
        LoggerModule.forRoot({
          pinoHttp: buildPinoHttpOptions({
            env: options.env,
            ...(options.logStream ? { logStream: options.logStream } : {}),
          }),
        }),
        DiscoveryModule,
        HealthModule,
        // Daily payment reminder run (D-082). Cron jobs stay off under NODE_ENV=test so no timer starts in tests.
        ScheduleModule.forRoot({ cronJobs: options.env.NODE_ENV !== "test" }),
        ...(options.extraModules ?? []),
        EnvModule.forRoot(options.env),
        DatabaseModule,
        AuthModule,
        AccessAdminModule,
        AssignmentsModule,
        CustomersModule,
        CrmModule,
        EnquiriesModule,
        TasksModule,
        SuppliersModule,
        CatalogModule,
        DestinationsModule,
        ItinerariesModule,
        ItineraryTemplatesModule,
        AccessReviewModule,
        EmployeesModule,
        DepartmentsModule,
        AuditLogsModule,
        DashboardModule,
        ReportsModule,
        PricingDataModule,
        PricingModule,
        QuotationsModule,
        BookingsModule,
        BookingServicesModule,
        PaymentsModule,
        InvoicesModule,
        SupplierBillsModule,
        FinanceExportsModule,
        RemindersModule,
      ],
      providers: [
        // The single global guard: session, second factor, CSRF, permission (EMPLOYEE_ACCESS §8).
        { provide: APP_GUARD, useClass: AuthGuard },
        { provide: APP_FILTER, useClass: ProblemFilter },
        RouteInventory,
      ],
    };
  }
}
