/**
 * Quotation routes (QUO-001-BE; contract: packages/contracts/src/quotations.ts, QUOTATION_ROUTES). Each
 * route carries one quotations.* key (@Requires, 403 first); the service applies the record scope and
 * the enquiry visibility (404), the cost audience and the state rules. Responses are parsed with the
 * strict contract schemas on the way out.
 */
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
  StreamableFile,
} from "@nestjs/common";
import type { Request, Response } from "express";
import {
  approveQuotationRequestSchema,
  createQuotationRequestSchema,
  createWhatsappShareRequestSchema,
  finalizeQuotationRequestSchema,
  generateQuotationPdfResultSchema,
  quotationCustomerViewSchema,
  quotationDetailSchema,
  quotationListQuerySchema,
  quotationListResultSchema,
  quotationShareListSchema,
  markShareSharedResultSchema,
  quotationVersionSchema,
  rejectQuotationRequestSchema,
  replaceDraftPricingRequestSchema,
  reviseQuotationRequestSchema,
  updateDraftContentRequestSchema,
  whatsappShareResultSchema,
} from "@ghar/contracts";
import type { z } from "zod";
import { Requires } from "../access/decorators";
import type { RequestAuth } from "../access/principal.service";
import { Auth } from "../access/request-auth.decorator";
import { requestMeta } from "../common/request-meta";
import { uuidParam } from "../common/uuid.pipe";
import { ZodPipe } from "../common/zod.pipe";
import { QuotationDocumentsService } from "./quotation-documents.service";
import { QuotationsService } from "./quotations.service";

@Controller("quotations")
export class QuotationsController {
  constructor(
    @Inject(QuotationsService) private readonly svc: QuotationsService,
    @Inject(QuotationDocumentsService) private readonly docs: QuotationDocumentsService,
  ) {}

  @Get()
  @Requires("quotations.view")
  async list(
    @Auth() a: RequestAuth,
    @Query(ZodPipe(quotationListQuerySchema)) q: z.output<typeof quotationListQuerySchema>,
  ) {
    return quotationListResultSchema.parse(await this.svc.list(a.principal, q.enquiryId));
  }

  @Post()
  @Requires("quotations.create")
  async create(
    @Auth() a: RequestAuth,
    @Body(ZodPipe(createQuotationRequestSchema)) b: z.output<typeof createQuotationRequestSchema>,
    @Req() req: Request,
  ) {
    return quotationDetailSchema.parse(await this.svc.create(a.principal, b, requestMeta(req)));
  }

  @Get(":id")
  @Requires("quotations.view")
  async get(@Auth() a: RequestAuth, @Param("id", uuidParam) id: string) {
    return quotationDetailSchema.parse(await this.svc.get(a.principal, id));
  }

  @Get(":id/versions/:versionNo")
  @Requires("quotations.view")
  async version(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Param("versionNo", ParseIntPipe) versionNo: number,
  ) {
    return quotationVersionSchema.parse(await this.svc.version(a.principal, id, versionNo));
  }

  @Get(":id/versions/:versionNo/customer-view")
  @Requires("quotations.view")
  async customerView(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Param("versionNo", ParseIntPipe) versionNo: number,
  ) {
    return quotationCustomerViewSchema.parse(
      await this.svc.customerView(a.principal, id, versionNo),
    );
  }

  @Put(":id/draft/pricing")
  @Requires("quotations.edit")
  async replacePricing(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(replaceDraftPricingRequestSchema))
    b: z.output<typeof replaceDraftPricingRequestSchema>,
    @Req() req: Request,
  ) {
    return quotationDetailSchema.parse(
      await this.svc.replaceDraftPricing(a.principal, id, b, requestMeta(req)),
    );
  }

  @Patch(":id/draft/content")
  @Requires("quotations.edit")
  async updateContent(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(updateDraftContentRequestSchema))
    b: z.output<typeof updateDraftContentRequestSchema>,
    @Req() req: Request,
  ) {
    return quotationDetailSchema.parse(
      await this.svc.updateContent(a.principal, id, b, requestMeta(req)),
    );
  }

  @Post(":id/finalize")
  @HttpCode(200)
  @Requires("quotations.edit")
  async finalize(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(finalizeQuotationRequestSchema))
    b: z.output<typeof finalizeQuotationRequestSchema>,
    @Req() req: Request,
  ) {
    return quotationDetailSchema.parse(
      await this.svc.finalize(a.principal, id, b.expectedVersion, requestMeta(req)),
    );
  }

  @Post(":id/approve")
  @HttpCode(200)
  @Requires("quotations.approve")
  async approve(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(approveQuotationRequestSchema))
    b: z.output<typeof approveQuotationRequestSchema>,
    @Req() req: Request,
  ) {
    return quotationDetailSchema.parse(
      await this.svc.approve(a.principal, id, b.expectedVersion, b.comment, requestMeta(req)),
    );
  }

  @Post(":id/reject")
  @HttpCode(200)
  @Requires("quotations.approve")
  async reject(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(rejectQuotationRequestSchema))
    b: z.output<typeof rejectQuotationRequestSchema>,
    @Req() req: Request,
  ) {
    return quotationDetailSchema.parse(
      await this.svc.reject(a.principal, id, b.expectedVersion, b.comment, requestMeta(req)),
    );
  }

  @Post(":id/revise")
  @HttpCode(200)
  @Requires("quotations.edit")
  async revise(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Body(ZodPipe(reviseQuotationRequestSchema))
    b: z.output<typeof reviseQuotationRequestSchema>,
    @Req() req: Request,
  ) {
    return quotationDetailSchema.parse(
      await this.svc.revise(a.principal, id, b.expectedVersion, requestMeta(req)),
    );
  }

  // ---- QUO-002 (D-077): PDF and manual WhatsApp sharing ----------------------------------------

  /** Stored PDF of an APPROVED version: rendered once, then returned as stored (created:false). */
  @Post(":id/versions/:versionNo/pdf")
  @HttpCode(200)
  @Requires("quotations.view")
  async generatePdf(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Param("versionNo", ParseIntPipe) versionNo: number,
    @Req() req: Request,
  ) {
    return generateQuotationPdfResultSchema.parse(
      await this.docs.generatePdf(a.principal, id, versionNo, requestMeta(req)),
    );
  }

  /** The stored PDF bytes (application/pdf, attachment); 404 until generated. Audited. */
  @Get(":id/versions/:versionNo/pdf")
  @Requires("quotations.view")
  async downloadPdf(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Param("versionNo", ParseIntPipe) versionNo: number,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const file = await this.docs.downloadPdf(a.principal, id, versionNo, requestMeta(req));
    res.set({ "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
    return new StreamableFile(file.content, {
      type: "application/pdf",
      disposition: `attachment; filename="${file.filename}"`,
      length: file.content.length,
    });
  }

  @Get(":id/shares")
  @Requires("quotations.view")
  async listShares(@Auth() a: RequestAuth, @Param("id", uuidParam) id: string) {
    return quotationShareListSchema.parse(await this.docs.listShares(a.principal, id));
  }

  /** Builds the wa.me link with the customer-safe message and records LINK_GENERATED. */
  @Post(":id/versions/:versionNo/shares/whatsapp")
  @Requires("quotations.edit")
  async createWhatsappShare(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Param("versionNo", ParseIntPipe) versionNo: number,
    @Body(ZodPipe(createWhatsappShareRequestSchema))
    b: z.output<typeof createWhatsappShareRequestSchema>,
    @Req() req: Request,
  ) {
    return whatsappShareResultSchema.parse(
      await this.docs.createWhatsappShare(
        a.principal,
        id,
        versionNo,
        b.phoneE164,
        requestMeta(req),
      ),
    );
  }

  /** The employee confirms they sent the PDF: LINK_GENERATED → MARKED_SHARED, once. */
  @Post(":id/shares/:shareId/mark-shared")
  @HttpCode(200)
  @Requires("quotations.edit")
  async markShared(
    @Auth() a: RequestAuth,
    @Param("id", uuidParam) id: string,
    @Param("shareId", uuidParam) shareId: string,
    @Req() req: Request,
  ) {
    return markShareSharedResultSchema.parse(
      await this.docs.markShared(a.principal, id, shareId, requestMeta(req)),
    );
  }
}
