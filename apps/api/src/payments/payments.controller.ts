/**
 * Customer payment routes (FIN-001-BE; contract: packages/contracts/src/payments.ts, PAYMENT_ROUTES). Each
 * route carries one finance.* key (@Requires, 403 first); the service then applies sensitive.customer_payments,
 * the record scope of the booking and the state rules. Responses pass the strict contract schemas.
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
  StreamableFile,
} from "@nestjs/common";
import type { Request, Response } from "express";
import {
  bookingPaymentsSchema,
  confirmPaymentRequestSchema,
  failPaymentRequestSchema,
  paymentReturnRequestSchema,
  paymentSchema,
  recordPaymentRequestSchema,
  type ConfirmPaymentRequest,
  type FailPaymentRequest,
  type PaymentReturnRequest,
  type RecordPaymentRequest,
  type SetCancellationSettlementRequest,
  setCancellationSettlementRequestSchema,
  type TcsPreviewQuery,
  tcsPreviewQuerySchema,
  tcsPreviewSchema,
} from "@ghar/contracts";
import { Requires } from "../access/decorators";
import type { RequestAuth } from "../access/principal.service";
import { Auth } from "../access/request-auth.decorator";
import { requestMeta } from "../common/request-meta";
import { uuidParam } from "../common/uuid.pipe";
import { ZodPipe } from "../common/zod.pipe";
import { PaymentsService } from "./payments.service";

@Controller()
export class PaymentsController {
  constructor(@Inject(PaymentsService) private readonly svc: PaymentsService) {}

  /** FIN-007 (D-096): the TCS a receipt of this amount and date would carry (nothing is stored). */
  @Get("bookings/:id/payments/tcs-preview")
  @Requires("finance.create")
  async tcsPreview(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Query(ZodPipe(tcsPreviewQuerySchema)) q: TcsPreviewQuery,
  ) {
    return tcsPreviewSchema.parse(await this.svc.tcsPreview(a.principal, id, q));
  }

  @Get("bookings/:id/payments")
  @Requires("finance.view")
  async listForBooking(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Req() req: Request,
  ) {
    return bookingPaymentsSchema.parse(
      await this.svc.listForBooking(a.principal, id, requestMeta(req)),
    );
  }

  /** 201 when created; 200 when the same idempotency key and body replay an existing payment. */
  @Post("bookings/:id/payments")
  @Requires("finance.create")
  async record(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(recordPaymentRequestSchema)) b: RecordPaymentRequest,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.svc.record(a.principal, id, b, requestMeta(req));
    if (!r.created) res.status(200);
    return paymentSchema.parse(r.payment);
  }

  @Post("payments/:id/confirm")
  @HttpCode(200)
  @Requires("finance.create")
  async confirm(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(confirmPaymentRequestSchema)) b: ConfirmPaymentRequest,
    @Req() req: Request,
  ) {
    return paymentSchema.parse(await this.svc.confirm(a.principal, id, b, requestMeta(req)));
  }

  @Post("payments/:id/fail")
  @HttpCode(200)
  @Requires("finance.create")
  async fail(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(failPaymentRequestSchema)) b: FailPaymentRequest,
    @Req() req: Request,
  ) {
    return paymentSchema.parse(await this.svc.fail(a.principal, id, b, requestMeta(req)));
  }

  /** 201 when created; 200 when the same idempotency key and body replay an existing return. */
  @Post("payments/:id/refunds")
  @Requires("finance.approve")
  async returnPayment(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(paymentReturnRequestSchema)) b: PaymentReturnRequest,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.svc.returnPayment(a.principal, id, b, requestMeta(req));
    if (!r.created) res.status(200);
    return paymentSchema.parse(r.payment);
  }

  /**
   * FIN-006 (D-094): the cancellation charge of a CANCELLED booking, appended as the next revision (201). Answers
   * the payments view. finance.approve here; sensitive.customer_payments is checked by the service (403 naming it).
   */
  @Post("bookings/:id/cancellation-settlement")
  @Requires("finance.approve")
  async settleCancellation(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(setCancellationSettlementRequestSchema)) b: SetCancellationSettlementRequest,
    @Req() req: Request,
  ) {
    return bookingPaymentsSchema.parse(
      await this.svc.settleCancellation(a.principal, id, b, requestMeta(req)),
    );
  }

  /** The receipt of a RECEIVED payment (application/pdf, attachment). Not cached. */
  @Get("payments/:id/receipt")
  @Requires("finance.view")
  async receipt(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const file = await this.svc.receiptPdf(a.principal, id, requestMeta(req));
    res.set({ "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
    return new StreamableFile(file.content, {
      type: "application/pdf",
      disposition: `attachment; filename="${file.filename}"`,
      length: file.content.length,
    });
  }
}
