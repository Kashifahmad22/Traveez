/**
 * TEST-ONLY harness routes (never compiled into the app: they live under test/).
 * Hotel/transport/supplier/quotation endpoints arrive in Phases 3–4. Until then these routes let the
 * integration tests prove, over real HTTP, that the REAL AuthGuard + DB-loaded principal + access core
 * enforce hotel/transport isolation and cost-field omission. Supplier rows here are fixed data.
 */
import { Controller, Get, Module, NotFoundException, Param } from "@nestjs/common";
import { Authenticated, Requires } from "../../../src/access/decorators";
import {
  projectFields,
  supplierModule,
  type SupplierCategory,
  visibleSupplierCategories,
} from "../../../src/access/access-core";
import type { RequestAuth } from "../../../src/access/principal.service";
import { Auth } from "../../../src/access/request-auth.decorator";
import { PermissionDeniedException } from "../../../src/access/exceptions";

export const HARNESS_SUPPLIERS: { id: string; name: string; category: SupplierCategory }[] = [
  { id: "0193a9f2-6c1e-7b3a-9f00-00000000a001", name: "Sea View Resort", category: "HOTEL" },
  { id: "0193a9f2-6c1e-7b3a-9f00-00000000a002", name: "Goa Cabs", category: "TRANSPORT" },
  { id: "0193a9f2-6c1e-7b3a-9f00-00000000a003", name: "Scuba Goa", category: "ACTIVITY" },
];

@Controller("test")
class HarnessController {
  @Get("hotels")
  @Requires("hotels.view")
  hotels() {
    return { items: HARNESS_SUPPLIERS.filter((s) => s.category === "HOTEL") };
  }

  @Get("transport")
  @Requires("transport.view")
  transport() {
    return { items: HARNESS_SUPPLIERS.filter((s) => s.category === "TRANSPORT") };
  }

  @Get("suppliers")
  @Authenticated()
  suppliers(@Auth() a: RequestAuth) {
    const cats = visibleSupplierCategories(a.principal, "view");
    if (cats.length === 0) throw new PermissionDeniedException("suppliers.view");
    return { items: HARNESS_SUPPLIERS.filter((s) => cats.includes(s.category)) };
  }

  @Get("suppliers/:id")
  @Authenticated()
  supplier(@Auth() a: RequestAuth, @Param("id") id: string) {
    const s = HARNESS_SUPPLIERS.find((x) => x.id === id);
    if (!s || !visibleSupplierCategories(a.principal, "view").includes(s.category))
      throw new NotFoundException();
    return { ...s, module: supplierModule(s.category) };
  }

  /** A quotation line as the costing engine would produce it; projected per caller. */
  @Get("quotation-line")
  @Requires("quotations.view")
  line(@Auth() a: RequestAuth) {
    const hotelLine = {
      description: "Sea View Resort, 4N",
      sellExTaxPaise: "4200000",
      costPaise: "3500000",
      marginPaise: "700000",
    };
    const transportLine = {
      description: "Goa Cabs, 5 days",
      sellExTaxPaise: "1500000",
      costPaise: "1200000",
      marginPaise: "300000",
    };
    return {
      lines: [
        projectFields(a.principal, hotelLine, {
          costPaise: ["sensitive.hotel_rates"],
          marginPaise: ["sensitive.margins"],
        }),
        projectFields(a.principal, transportLine, {
          costPaise: ["sensitive.transport_costs"],
          marginPaise: ["sensitive.margins"],
        }),
      ],
    };
  }
}

@Module({ controllers: [HarnessController] })
// eslint-disable-next-line @typescript-eslint/no-extraneous-class
export class HarnessModule {}
