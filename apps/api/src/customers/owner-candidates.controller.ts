import { Controller, Get, Inject, Param, Query } from "@nestjs/common";
import {
  ownerCandidateListSchema,
  ownerCandidateQuerySchema,
  type OwnerCandidateQuery,
} from "@ghar/contracts";
import { Requires } from "../access/decorators";
import { Auth } from "../access/request-auth.decorator";
import type { RequestAuth } from "../access/principal.service";
import { uuidParam } from "../common/uuid.pipe";
import { ZodPipe } from "../common/zod.pipe";
import { OwnerCandidatesService } from "./owner-candidates.service";

/**
 * Owner pickers (G2, D-067), [customers.assign], no employees.view. Registered BEFORE
 * CustomersController so GET /customers/owner-candidates is never captured by GET /customers/:id.
 * A customer outside the caller's assign scope answers 404 like a missing one.
 */
@Controller("customers")
export class OwnerCandidatesController {
  constructor(@Inject(OwnerCandidatesService) private readonly svc: OwnerCandidatesService) {}

  @Get("owner-candidates")
  @Requires("customers.assign")
  async forCreate(
    @Auth() a: RequestAuth,
    @Query(ZodPipe(ownerCandidateQuerySchema)) q: OwnerCandidateQuery,
  ) {
    return ownerCandidateListSchema.parse(await this.svc.forCreate(a.principal, q));
  }

  @Get(":id/transfer-candidates")
  @Requires("customers.assign")
  async forCustomer(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Query(ZodPipe(ownerCandidateQuerySchema)) q: OwnerCandidateQuery,
  ) {
    return ownerCandidateListSchema.parse(await this.svc.forCustomer(a.principal, id, q));
  }
}
