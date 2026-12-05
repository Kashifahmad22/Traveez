import { Body, Controller, Get, HttpCode, Inject, Param, Post, Req } from "@nestjs/common";
import type { Request } from "express";
import { markAccessReviewedRequestSchema } from "@ghar/contracts";
import type { z } from "zod";
import { OwnerOnly } from "../access/decorators";
import type { RequestAuth } from "../access/principal.service";
import { Auth } from "../access/request-auth.decorator";
import { requestMeta } from "../common/request-meta";
import { uuidParam } from "../common/uuid.pipe";
import { ZodPipe } from "../common/zod.pipe";
import { AccessReviewService } from "./access-review.service";

/** Owner-only (D-046): reveals everything about an employee's access. */
@Controller("access-review/employees")
export class AccessReviewController {
  constructor(@Inject(AccessReviewService) private readonly svc: AccessReviewService) {}

  @Get(":id")
  @OwnerOnly()
  review(@Auth() a: RequestAuth, @Param("id", uuidParam) id: string) {
    return this.svc.review(a.principal, id);
  }

  @Post(":id/reviewed")
  @HttpCode(200)
  @OwnerOnly()
  reviewed(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(markAccessReviewedRequestSchema))
    b: z.output<typeof markAccessReviewedRequestSchema>,
    @Req() req: Request,
  ) {
    return this.svc.markReviewed(a.principal, id, b.notes, requestMeta(req));
  }
}
