/**
 * Draft invoice and credit note routes (FIN-004-BE; contract: packages/contracts/src/invoices.ts, INVOICE_ROUTES).
 * Each route carries one finance.* key (@Requires, 403 first); the service then applies sensitive.customer_payments,
 * the booking finance scope and the state rules. Responses pass the strict contract schemas. The address route
 * (PUT /gst-registrations/:id/address) lives with the other GST registration routes.
 */
import {
  Body,
  Controller,
  Get,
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
  type IssueCreditNoteRequest,
  type IssueInvoiceRequest,
  invoiceDetailSchema,
  invoiceListQuerySchema,
  invoiceListResultSchema,
  issueCreditNoteRequestSchema,
  issueInvoiceRequestSchema,
} from "@ghar/contracts";
import type { z } from "zod";
import { Requires } from "../access/decorators";
import type { RequestAuth } from "../access/principal.service";
import { Auth } from "../access/request-auth.decorator";
import { requestMeta } from "../common/request-meta";
import { uuidParam } from "../common/uuid.pipe";
import { ZodPipe } from "../common/zod.pipe";
import { InvoicesService } from "./invoices.service";

@Controller()
export class InvoicesController {
  constructor(@Inject(InvoicesService) private readonly svc: InvoicesService) {}

  @Get("invoices")
  @Requires("finance.view")
  async list(
    @Auth() a: RequestAuth,
    @Query(ZodPipe(invoiceListQuerySchema)) q: z.output<typeof invoiceListQuerySchema>,
  ) {
    return invoiceListResultSchema.parse(await this.svc.list(a.principal, q));
  }

  @Get("invoices/:id")
  @Requires("finance.view")
  async detail(@Auth() a: RequestAuth, @Param("id", uuidParam) id: string) {
    return invoiceDetailSchema.parse(await this.svc.detail(a.principal, id));
  }

  /** The invoice PDF (application/pdf, attachment). Not cached. */
  @Get("invoices/:id/pdf")
  @Requires("finance.view")
  async invoicePdf(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const file = await this.svc.invoicePdf(a.principal, id);
    return this.pdf(res, file);
  }

  /** 201 when issued; 200 when the same idempotency key and body replay the invoice. */
  @Post("bookings/:id/invoices")
  @Requires("finance.create")
  async issue(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(issueInvoiceRequestSchema)) b: IssueInvoiceRequest,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.svc.issue(a.principal, id, b, requestMeta(req));
    if (!r.created) res.status(200);
    return invoiceDetailSchema.parse(r.invoice);
  }

  /** 201 when issued; 200 when the same idempotency key and body replay the note. Answers the invoice. */
  @Post("invoices/:id/credit-notes")
  @Requires("finance.approve")
  async creditNote(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(issueCreditNoteRequestSchema)) b: IssueCreditNoteRequest,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.svc.creditNote(a.principal, id, b, requestMeta(req));
    if (!r.created) res.status(200);
    return invoiceDetailSchema.parse(r.invoice);
  }

  /** The credit note PDF (application/pdf, attachment). Not cached. */
  @Get("credit-notes/:id/pdf")
  @Requires("finance.view")
  async creditNotePdf(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const file = await this.svc.creditNotePdf(a.principal, id);
    return this.pdf(res, file);
  }

  private pdf(res: Response, file: { content: Buffer; filename: string }) {
    res.set({ "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
    return new StreamableFile(file.content, {
      type: "application/pdf",
      disposition: `attachment; filename="${file.filename}"`,
      length: file.content.length,
    });
  }
}
