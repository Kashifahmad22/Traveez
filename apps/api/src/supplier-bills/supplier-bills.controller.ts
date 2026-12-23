/**
 * Supplier bill and payment routes (FIN-008-BE; contract: packages/contracts/src/supplier-bills.ts,
 * SUPPLIER_BILL_ROUTES). Each route carries one finance.* key (@Requires, 403 first); the service then applies
 * sensitive.supplier_payments, the record scope of the bill and the state rules. Responses pass the strict
 * contract schemas. Replays of a payment answer 200, a new payment 201.
 */
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  Req,
  Res,
} from "@nestjs/common";
import type { Request, Response } from "express";
import {
  cancelSupplierBillRequestSchema,
  createSupplierBillRequestSchema,
  recordSupplierPaymentRequestSchema,
  reverseSupplierPaymentRequestSchema,
  supplierBillDetailSchema,
  supplierBillListQuerySchema,
  supplierBillListResultSchema,
  type CreateSupplierBillRequest,
  type RecordSupplierPaymentRequest,
} from "@ghar/contracts";
import type { z } from "zod";
import { Requires } from "../access/decorators";
import type { RequestAuth } from "../access/principal.service";
import { Auth } from "../access/request-auth.decorator";
import { requestMeta } from "../common/request-meta";
import { uuidParam } from "../common/uuid.pipe";
import { ZodPipe } from "../common/zod.pipe";
import { SupplierBillsService } from "./supplier-bills.service";

@Controller()
export class SupplierBillsController {
  constructor(@Inject(SupplierBillsService) private readonly svc: SupplierBillsService) {}

  @Get("supplier-bills")
  @Requires("finance.view")
  async list(
    @Auth() a: RequestAuth,
    @Query(ZodPipe(supplierBillListQuerySchema)) q: z.output<typeof supplierBillListQuerySchema>,
  ) {
    return supplierBillListResultSchema.parse(await this.svc.list(a.principal, q));
  }

  @Post("supplier-bills")
  @Requires("finance.create")
  async create(
    @Auth() a: RequestAuth,
    @Body(ZodPipe(createSupplierBillRequestSchema)) b: CreateSupplierBillRequest,
    @Req() req: Request,
  ) {
    return supplierBillDetailSchema.parse(await this.svc.create(a.principal, b, requestMeta(req)));
  }

  @Get("supplier-bills/:id")
  @Requires("finance.view")
  async get(@Auth() a: RequestAuth, @Param("id", uuidParam) id: string) {
    return supplierBillDetailSchema.parse(await this.svc.get(a.principal, id));
  }

  @Post("supplier-bills/:id/cancel")
  @HttpCode(200)
  @Requires("finance.edit")
  async cancel(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(cancelSupplierBillRequestSchema))
    b: z.output<typeof cancelSupplierBillRequestSchema>,
    @Req() req: Request,
  ) {
    return supplierBillDetailSchema.parse(
      await this.svc.cancel(a.principal, id, b, requestMeta(req)),
    );
  }

  /** 201 when created; 200 when the same idempotency key and body replay an existing payment. */
  @Post("supplier-bills/:id/payments")
  @Requires("finance.create")
  async pay(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(recordSupplierPaymentRequestSchema)) b: RecordSupplierPaymentRequest,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.svc.recordPayment(a.principal, id, b, requestMeta(req));
    if (!r.created) res.status(200);
    return supplierBillDetailSchema.parse(r.bill);
  }

  @Post("supplier-payments/:id/reverse")
  @HttpCode(200)
  @Requires("finance.approve")
  async reverse(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(reverseSupplierPaymentRequestSchema))
    b: z.output<typeof reverseSupplierPaymentRequestSchema>,
    @Req() req: Request,
  ) {
    return supplierBillDetailSchema.parse(
      await this.svc.reversePayment(a.principal, id, b, requestMeta(req)),
    );
  }
}
