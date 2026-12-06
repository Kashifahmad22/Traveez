import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Req } from "@nestjs/common";
import type { Request } from "express";
import {
  approveCustomerAccessRequestSchema,
  createCustomerAccessRequestSchema,
  customerAccessRequestListQuerySchema,
  customerAccessRequestReviewSchema,
  customerAccessRequestSchema,
  customerLookupQuerySchema,
  customerLookupResponseSchema,
  pageResultSchema,
  rejectCustomerAccessRequestSchema,
} from "@ghar/contracts";
import type { z } from "zod";
import { Requires } from "../access/decorators";
import type { RequestAuth } from "../access/principal.service";
import { Auth } from "../access/request-auth.decorator";
import { requestMeta } from "../common/request-meta";
import { uuidParam } from "../common/uuid.pipe";
import { ZodPipe } from "../common/zod.pipe";
import { CustomerAccessRequestsService } from "./customer-access-requests.service";
import { CustomerLookupService } from "./customer-lookup.service";

const requesterPage = pageResultSchema(customerAccessRequestSchema);
const reviewPage = pageResultSchema(customerAccessRequestReviewSchema);

/**
 * GET /customers/lookup (D-062). A separate controller registered BEFORE CustomersController, so
 * the literal path can never be captured by GET /customers/:id.
 */
@Controller("customers")
export class CustomerLookupController {
  constructor(@Inject(CustomerLookupService) private readonly svc: CustomerLookupService) {}

  @Get("lookup")
  @Requires("customers.create")
  async lookup(
    @Auth() a: RequestAuth,
    @Query(ZodPipe(customerLookupQuerySchema)) q: z.output<typeof customerLookupQuerySchema>,
    @Req() req: Request,
  ) {
    return customerLookupResponseSchema.parse(
      await this.svc.lookup(a.principal, q.phone, requestMeta(req)),
    );
  }
}

/** Access requests (D-063): requester routes need customers.create, reviewer routes customers.assign. */
@Controller("customer-access-requests")
export class CustomerAccessRequestsController {
  constructor(
    @Inject(CustomerAccessRequestsService) private readonly svc: CustomerAccessRequestsService,
  ) {}

  @Post()
  @Requires("customers.create")
  async create(
    @Auth() a: RequestAuth,
    @Body(ZodPipe(createCustomerAccessRequestSchema))
    b: z.output<typeof createCustomerAccessRequestSchema>,
    @Req() req: Request,
  ) {
    return customerAccessRequestSchema.parse(
      await this.svc.create(a.principal, b, requestMeta(req)),
    );
  }

  @Get("mine")
  @Requires("customers.create")
  async mine(
    @Auth() a: RequestAuth,
    @Query(ZodPipe(customerAccessRequestListQuerySchema))
    q: z.output<typeof customerAccessRequestListQuerySchema>,
  ) {
    return requesterPage.parse(await this.svc.mine(a.principal, q));
  }

  @Post(":id/cancel")
  @HttpCode(200)
  @Requires("customers.create")
  async cancel(@Auth() a: RequestAuth, @Param("id", uuidParam) id: string, @Req() req: Request) {
    return customerAccessRequestSchema.parse(
      await this.svc.cancel(a.principal, id, requestMeta(req)),
    );
  }

  @Get()
  @Requires("customers.assign")
  async queue(
    @Auth() a: RequestAuth,
    @Query(ZodPipe(customerAccessRequestListQuerySchema))
    q: z.output<typeof customerAccessRequestListQuerySchema>,
  ) {
    return reviewPage.parse(await this.svc.queue(a.principal, q));
  }

  @Post(":id/approve")
  @HttpCode(200)
  @Requires("customers.assign")
  async approve(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(approveCustomerAccessRequestSchema))
    b: z.output<typeof approveCustomerAccessRequestSchema>,
    @Req() req: Request,
  ) {
    return customerAccessRequestReviewSchema.parse(
      await this.svc.approve(a.principal, id, b.note, requestMeta(req)),
    );
  }

  @Post(":id/reject")
  @HttpCode(200)
  @Requires("customers.assign")
  async reject(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(rejectCustomerAccessRequestSchema))
    b: z.output<typeof rejectCustomerAccessRequestSchema>,
    @Req() req: Request,
  ) {
    return customerAccessRequestReviewSchema.parse(
      await this.svc.reject(a.principal, id, b.note, requestMeta(req)),
    );
  }
}
