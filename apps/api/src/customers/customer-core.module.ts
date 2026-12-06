import { Module } from "@nestjs/common";
import { CustomerLookupThrottle, InMemoryThrottleStore } from "../security/throttle";
import { CustomerAccessService } from "./customer-access.service";
import { PhoneRegistry } from "./phone-registry";

/**
 * Customer scope, phone registry and lookup throttle (orchestrator-owned). Shared by CustomersModule
 * and AssignmentsModule (CUSTOMER existence and scope checks). One throttle store per application.
 */
@Module({
  providers: [
    CustomerAccessService,
    PhoneRegistry,
    {
      provide: CustomerLookupThrottle,
      useFactory: () => new CustomerLookupThrottle(new InMemoryThrottleStore()),
    },
  ],
  exports: [CustomerAccessService, PhoneRegistry, CustomerLookupThrottle],
})
// eslint-disable-next-line @typescript-eslint/no-extraneous-class -- Nest module, decorated class
export class CustomerCoreModule {}
