/**
 * FIN-005-BE accountant exports (D-093; contract: packages/contracts/src/finance-exports.ts, FINANCE_EXPORT_ROUTES).
 * Each register carries `finance.export` (@Requires, 403 first); the service then applies the register's sensitive
 * key (403 naming it) and the record scopes. `from`/`to` are validated by financeExportQuerySchema (400). The file
 * is text/csv (UTF-8, BOM), an attachment named by financeExportFileName, never cached.
 */
import { Controller, Get, Inject, Query, Req, Res, StreamableFile } from "@nestjs/common";
import type { Request, Response } from "express";
import {
  type FinanceExportQuery,
  type FinanceRegister,
  financeExportFileName,
  financeExportQuerySchema,
} from "@ghar/contracts";
import { Requires } from "../access/decorators";
import type { RequestAuth } from "../access/principal.service";
import { Auth } from "../access/request-auth.decorator";
import { requestMeta } from "../common/request-meta";
import { ZodPipe } from "../common/zod.pipe";
import { type FinanceExportResult, FinanceExportsService } from "./finance-exports.service";

/** The CSV attachment: UTF-8 with its BOM, no caching, never sniffed. */
function csvAttachment(
  res: Response,
  register: FinanceRegister,
  q: FinanceExportQuery,
  out: FinanceExportResult,
): StreamableFile {
  res.set({ "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
  const body = Buffer.from(out.csv, "utf8");
  return new StreamableFile(body, {
    type: "text/csv; charset=utf-8",
    disposition: `attachment; filename="${financeExportFileName(register, q.from, q.to)}"`,
    length: body.length,
  });
}

@Controller("finance/exports")
export class FinanceExportsController {
  constructor(@Inject(FinanceExportsService) private readonly svc: FinanceExportsService) {}

  @Get("sales-register")
  @Requires("finance.export")
  async sales(
    @Auth() a: RequestAuth,
    @Query(ZodPipe(financeExportQuerySchema)) q: FinanceExportQuery,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const out = await this.svc.salesRegister(a.principal, q, requestMeta(req));
    return csvAttachment(res, "sales-register", q, out);
  }

  @Get("receipts-register")
  @Requires("finance.export")
  async receipts(
    @Auth() a: RequestAuth,
    @Query(ZodPipe(financeExportQuerySchema)) q: FinanceExportQuery,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const out = await this.svc.receiptsRegister(a.principal, q, requestMeta(req));
    return csvAttachment(res, "receipts-register", q, out);
  }

  @Get("purchase-register")
  @Requires("finance.export")
  async purchases(
    @Auth() a: RequestAuth,
    @Query(ZodPipe(financeExportQuerySchema)) q: FinanceExportQuery,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const out = await this.svc.purchaseRegister(a.principal, q, requestMeta(req));
    return csvAttachment(res, "purchase-register", q, out);
  }

  @Get("tcs-register")
  @Requires("finance.export")
  async tcs(
    @Auth() a: RequestAuth,
    @Query(ZodPipe(financeExportQuerySchema)) q: FinanceExportQuery,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const out = await this.svc.tcsRegister(a.principal, q, requestMeta(req));
    return csvAttachment(res, "tcs-register", q, out);
  }

  @Get("supplier-payments-register")
  @Requires("finance.export")
  async supplierPayments(
    @Auth() a: RequestAuth,
    @Query(ZodPipe(financeExportQuerySchema)) q: FinanceExportQuery,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const out = await this.svc.supplierPaymentsRegister(a.principal, q, requestMeta(req));
    return csvAttachment(res, "supplier-payments-register", q, out);
  }
}
