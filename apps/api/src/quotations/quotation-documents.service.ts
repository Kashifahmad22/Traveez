/**
 * Quotation PDF and manual WhatsApp sharing (QUO-002-BE, D-077). Every decision goes through the
 * quotation's record scope and its enquiry's visibility (404 otherwise), as in QUO-001. Only APPROVED
 * versions have a PDF or a share (422 version_not_approved); only the newest APPROVED version may be
 * shared; a share needs a stored PDF, an unexpired validity and a customer the caller sees under
 * customers.view. Stored PDFs and share rows are immutable (database triggers). Audit rows carry ids,
 * version numbers and hashes only: never a phone number, a message or an amount.
 */
import { createHash } from "node:crypto";
import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import { enquiryClosed, lockEnquiryState } from "../itineraries/itinerary-lock";
import {
  isQuotationExpired,
  maskPhone,
  QUOTATION_PDF_TEMPLATE_VERSION,
  QUOTATION_WHATSAPP_ATTACH_NOTICE,
  type QuotationDetail,
  type QuotationPdf,
  type QuotationShare,
  whatsappClickToChatLink,
} from "@ghar/contracts";
import type { Principal } from "../access/access-core";
import { AuditService } from "../audit/audit.service";
import type { CrmMeta } from "../crm/crm-common";
import { PrismaService, type Tx } from "../db/prisma.service";
import { CustomerAccessService } from "../customers/customer-access.service";
import type { Prisma } from "../generated/prisma/client";
import { buildQuotationPdfModel } from "./quotation-pdf-model";
import { QuotationAccessService } from "./quotation-access.service";
import { QuotationPdfRenderer } from "./quotation-pdf-renderer";
import {
  QUOTATION_PDF_HEADER_TEMPLATE,
  renderQuotationFooter,
  renderQuotationHtml,
} from "./quotation-pdf-template";
import { buildWhatsappShareMessage } from "./quotation-share-message";
import { lockQuotation, kolkataToday, quotationRule } from "./quotation-lock";
import {
  customerViewOf,
  type QuotationCoreRow,
  QUOTATION_LINES_ORDER,
  type VersionRow,
} from "./quotation-views";

/** Result of POST .../pdf (contract: generateQuotationPdfResultSchema). */
export interface GeneratedPdf {
  pdf: QuotationPdf;
  created: boolean;
}

/** A stored PDF's bytes and headers, for GET .../pdf. */
export interface PdfDownload {
  content: Buffer;
  sha256: string;
  filename: string;
}

/** Result of POST .../shares/whatsapp. */
export interface WhatsappShareResult {
  share: QuotationShare;
  waLink: string;
  message: string;
  attachmentNotice: string;
}

type SharingView = NonNullable<QuotationDetail["sharing"]>;

const PDF_SELECT = {
  id: true,
  sha256: true,
  sizeBytes: true,
  templateVersion: true,
  createdAt: true,
  createdBy: { select: { id: true, name: true } },
  version: { select: { versionNo: true } },
} satisfies Prisma.QuotationPdfSelect;

type PdfRow = Prisma.QuotationPdfGetPayload<{ select: typeof PDF_SELECT }>;

const SHARE_INCLUDE = {
  version: { select: { versionNo: true } },
  createdBy: { select: { id: true, name: true } },
  markedSharedBy: { select: { id: true, name: true } },
} satisfies Prisma.QuotationShareInclude;

type ShareRow = Prisma.QuotationShareGetPayload<{ include: typeof SHARE_INCLUDE }>;

const iso = (d: Date | null): string | null => (d === null ? null : d.toISOString());
const day = (d: Date | null): string | null => (d === null ? null : d.toISOString().slice(0, 10));

function pdfView(r: PdfRow): QuotationPdf {
  return {
    versionNo: r.version.versionNo,
    templateVersion: r.templateVersion,
    sha256: r.sha256,
    sizeBytes: r.sizeBytes,
    createdAt: r.createdAt.toISOString(),
    createdBy: { employeeId: r.createdBy.id, name: r.createdBy.name },
  };
}

function shareView(r: ShareRow): QuotationShare {
  return {
    id: r.id,
    versionNo: r.version.versionNo,
    channel: "WHATSAPP",
    method: "MANUAL_CLICK_TO_CHAT",
    recipientPhoneMasked: maskPhone(r.recipientPhoneE164),
    status: r.status,
    createdAt: r.createdAt.toISOString(),
    createdBy: { employeeId: r.createdBy.id, name: r.createdBy.name },
    markedSharedAt: iso(r.markedSharedAt),
    markedSharedBy: r.markedSharedBy
      ? { employeeId: r.markedSharedBy.id, name: r.markedSharedBy.name }
      : null,
  };
}

const pdfKey = (versionId: string) => ({
  versionId_templateVersion: { versionId, templateVersion: QUOTATION_PDF_TEMPLATE_VERSION },
});

@Injectable()
export class QuotationDocumentsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(QuotationAccessService) private readonly access: QuotationAccessService,
    @Inject(CustomerAccessService) private readonly customers: CustomerAccessService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(QuotationPdfRenderer) private readonly renderer: QuotationPdfRenderer,
  ) {}

  /** POST .../pdf: the stored PDF of an APPROVED version, rendered once per template version. */
  async generatePdf(
    p: Principal,
    id: string,
    versionNo: number,
    meta: CrmMeta,
  ): Promise<GeneratedPdf> {
    const q = await this.access.loadScoped(p, "quotations.view", id);
    await this.visibleCustomer(p, q);
    const v = await this.approvedVersion(p, q.id, versionNo);
    const existing = await this.prisma.quotationPdf.findUnique({
      where: pdfKey(v.id),
      select: PDF_SELECT,
    });
    if (existing) return { pdf: pdfView(existing), created: false };

    // Rendering is slow and touches no row: it runs outside any transaction.
    const rendered = await this.render(p, q, v);
    const sha256 = createHash("sha256").update(rendered).digest("hex");

    return this.prisma.$transaction(async (tx) => {
      await lockQuotation(tx, p.organizationId, id);
      const inserted = await tx.quotationPdf.createMany({
        data: [
          {
            organizationId: p.organizationId,
            versionId: v.id,
            templateVersion: QUOTATION_PDF_TEMPLATE_VERSION,
            sha256,
            sizeBytes: rendered.length,
            content: new Uint8Array(rendered),
            createdById: p.employeeId,
          },
        ],
        skipDuplicates: true,
      });
      if (inserted.count === 0) {
        const row = await tx.quotationPdf.findUniqueOrThrow({
          where: pdfKey(v.id),
          select: PDF_SELECT,
        });
        return { pdf: pdfView(row), created: false };
      }
      await this.audit.record(tx, {
        ...this.auditBase(p, meta),
        action: "QUOTATION_PDF_GENERATED",
        entityType: "Quotation",
        entityId: id,
        after: {
          versionNo,
          templateVersion: QUOTATION_PDF_TEMPLATE_VERSION,
          sha256,
          sizeBytes: rendered.length,
        } as Prisma.InputJsonObject,
      });
      const row = await tx.quotationPdf.findUniqueOrThrow({
        where: pdfKey(v.id),
        select: PDF_SELECT,
      });
      return { pdf: pdfView(row), created: true };
    });
  }

  /** GET .../pdf: the stored PDF of this version at the current template version, else 404. */
  async downloadPdf(
    p: Principal,
    id: string,
    versionNo: number,
    meta: CrmMeta,
  ): Promise<PdfDownload> {
    const q = await this.access.loadScoped(p, "quotations.view", id);
    await this.visibleCustomer(p, q);
    const v = await this.prisma.quotationVersion.findFirst({
      where: { quotationId: q.id, organizationId: p.organizationId, versionNo },
      select: { id: true },
    });
    if (!v) throw new NotFoundException();
    const row = await this.prisma.quotationPdf.findUnique({ where: pdfKey(v.id) });
    if (!row) throw new NotFoundException();
    await this.prisma.$transaction(async (tx) => {
      await this.audit.record(tx, {
        ...this.auditBase(p, meta),
        action: "QUOTATION_PDF_DOWNLOADED",
        entityType: "Quotation",
        entityId: id,
        after: { versionNo } as Prisma.InputJsonObject,
      });
    });
    return {
      content: Buffer.from(row.content),
      sha256: row.sha256,
      filename: `${q.number}-v${versionNo}.pdf`,
    };
  }

  /** POST .../versions/:versionNo/shares/whatsapp: records a LINK_GENERATED share and builds the link. */
  async createWhatsappShare(
    p: Principal,
    id: string,
    versionNo: number,
    phoneE164: string | undefined,
    meta: CrmMeta,
  ): Promise<WhatsappShareResult> {
    const q = await this.access.loadScoped(p, "quotations.edit", id);
    const customer = await this.visibleCustomer(p, q);
    return this.prisma.$transaction(async (tx) => {
      // Same lock order and archive guard as every other quotation change (D-076).
      const enq = await lockEnquiryState(tx, p.organizationId, q.enquiryId, false);
      if (enquiryClosed(enq)) {
        throw quotationRule(
          "enquiry_archived",
          "Restore the enquiry and its customer before sharing its quotation",
        );
      }
      await lockQuotation(tx, p.organizationId, id);
      const v = await this.approvedVersionIn(tx, p.organizationId, q.id, versionNo);
      const newest = await tx.quotationVersion.findFirstOrThrow({
        where: { quotationId: q.id, organizationId: p.organizationId, state: "APPROVED" },
        orderBy: { versionNo: "desc" },
        select: { versionNo: true },
      });
      if (newest.versionNo !== v.versionNo) {
        throw quotationRule(
          "not_latest_approved",
          "Only the newest approved version of this quotation can be shared",
        );
      }
      if (isQuotationExpired(day(v.validUntil), kolkataToday())) {
        throw quotationRule(
          "quotation_expired",
          "This version has expired; revise it before sharing",
        );
      }
      const pdf = await tx.quotationPdf.findUnique({ where: pdfKey(v.id), select: { id: true } });
      if (!pdf) throw quotationRule("pdf_required", "Generate the PDF before sharing this version");

      const phone = this.recipientOf(customer.phones, phoneE164);
      const view = customerViewOf(q, v);
      const employee = await tx.employee.findFirstOrThrow({
        where: { id: p.employeeId, organizationId: p.organizationId },
        select: { name: true },
      });
      const org = await tx.organization.findUniqueOrThrow({
        where: { id: p.organizationId },
        select: { tradeName: true },
      });
      const message = buildWhatsappShareMessage({
        customerName: view.customerName,
        number: view.number,
        versionNo: view.versionNo,
        itineraryTitle: view.itinerary.title,
        travelStart: view.itinerary.travelStart,
        travelEnd: view.itinerary.travelEnd,
        grandTotalPaise: view.pricing.totals.grandTotalPaise,
        estimate: view.pricing.estimate,
        validUntil: view.validUntil,
        employeeName: employee.name,
        tradeName: org.tradeName,
      });
      const created = await tx.quotationShare.create({
        data: {
          organizationId: p.organizationId,
          quotationId: q.id,
          versionId: v.id,
          recipientPhoneE164: phone,
          createdById: p.employeeId,
        },
        include: SHARE_INCLUDE,
      });
      await this.audit.record(tx, {
        ...this.auditBase(p, meta),
        action: "QUOTATION_SHARE_LINK_CREATED",
        entityType: "Quotation",
        entityId: id,
        after: { shareId: created.id, versionNo } as Prisma.InputJsonObject,
      });
      return {
        share: shareView(created),
        waLink: whatsappClickToChatLink(phone, message),
        message,
        attachmentNotice: QUOTATION_WHATSAPP_ATTACH_NOTICE,
      };
    });
  }

  /** POST .../shares/:shareId/mark-shared: LINK_GENERATED → MARKED_SHARED, once. */
  async markShared(
    p: Principal,
    id: string,
    shareId: string,
    meta: CrmMeta,
  ): Promise<QuotationShare> {
    const q = await this.access.loadScoped(p, "quotations.edit", id);
    return this.prisma.$transaction(async (tx) => {
      await lockQuotation(tx, p.organizationId, id);
      const share = await tx.quotationShare.findFirst({
        where: { id: shareId, quotationId: q.id, organizationId: p.organizationId },
        select: { id: true, version: { select: { versionNo: true } } },
      });
      if (!share) throw new NotFoundException();
      const res = await tx.quotationShare.updateMany({
        where: { id: shareId, organizationId: p.organizationId, status: "LINK_GENERATED" },
        data: {
          status: "MARKED_SHARED",
          markedSharedById: p.employeeId,
          markedSharedAt: new Date(),
        },
      });
      if (res.count === 0) {
        throw quotationRule("share_already_marked", "This share is already marked as sent");
      }
      await this.audit.record(tx, {
        ...this.auditBase(p, meta),
        action: "QUOTATION_SHARE_MARKED_SHARED",
        entityType: "Quotation",
        entityId: id,
        after: { shareId, versionNo: share.version.versionNo } as Prisma.InputJsonObject,
      });
      const row = await tx.quotationShare.findUniqueOrThrow({
        where: { id: shareId },
        include: SHARE_INCLUDE,
      });
      return shareView(row);
    });
  }

  /** GET .../shares: the share history of the quotation, newest first, numbers masked. */
  async listShares(p: Principal, id: string): Promise<{ items: QuotationShare[] }> {
    const q = await this.access.loadScoped(p, "quotations.view", id);
    const rows = await this.prisma.quotationShare.findMany({
      where: { quotationId: q.id, organizationId: p.organizationId },
      include: SHARE_INCLUDE,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
    return { items: rows.map(shareView) };
  }

  /**
   * QuotationDetail.sharing: the latest APPROVED version, its validity, expiry, stored PDF and whether
   * the caller may share it now. Null when nothing is approved.
   */
  async sharingOf(p: Principal, q: QuotationCoreRow): Promise<SharingView | null> {
    const v = await this.prisma.quotationVersion.findFirst({
      where: { quotationId: q.id, organizationId: p.organizationId, state: "APPROVED" },
      orderBy: { versionNo: "desc" },
      select: { id: true, versionNo: true, validUntil: true },
    });
    if (!v) return null;
    const pdfRow = await this.prisma.quotationPdf.findUnique({
      where: pdfKey(v.id),
      select: PDF_SELECT,
    });
    const customer = await this.prisma.customer.findFirst({
      where: { id: q.customerId, organizationId: p.organizationId },
    });
    const expired = isQuotationExpired(day(v.validUntil), kolkataToday());
    const seesCustomer =
      customer !== null && (await this.customers.canAccess(p, "customers.view", customer));
    return {
      versionNo: v.versionNo,
      validUntil: day(v.validUntil),
      expired,
      pdf: pdfRow ? pdfView(pdfRow) : null,
      canShare:
        this.access.canAccess(p, "quotations.edit", q) &&
        seesCustomer &&
        q.enquiry.archivedAt === null &&
        q.customer.archivedAt === null &&
        !expired &&
        pdfRow !== null,
    };
  }

  // ---- helpers ------------------------------------------------------------------------------------

  private async approvedVersion(
    p: Principal,
    quotationId: string,
    versionNo: number,
  ): Promise<VersionRow> {
    return this.approvedVersionIn(this.prisma, p.organizationId, quotationId, versionNo);
  }

  /** The version by number: 404 when missing, 422 version_not_approved unless APPROVED. */
  private async approvedVersionIn(
    db: Pick<Tx, "quotationVersion">,
    organizationId: string,
    quotationId: string,
    versionNo: number,
  ): Promise<VersionRow> {
    const v = await db.quotationVersion.findFirst({
      where: { quotationId, organizationId, versionNo },
      include: { lines: { orderBy: QUOTATION_LINES_ORDER } },
    });
    if (!v) throw new NotFoundException();
    if (v.state !== "APPROVED") {
      throw quotationRule("version_not_approved", "Only an approved version has a PDF or a share");
    }
    return v;
  }

  /**
   * The quotation's customer, which the caller must see under customers.view (404 otherwise): the
   * PDF prints the customer's number and a share messages it.
   */
  private async visibleCustomer(p: Principal, q: QuotationCoreRow) {
    const customer = await this.prisma.customer.findFirst({
      where: { id: q.customerId, organizationId: p.organizationId },
      include: { phones: true },
    });
    if (!customer || !(await this.customers.canAccess(p, "customers.view", customer))) {
      throw new NotFoundException();
    }
    return customer;
  }

  /** The number to message: the requested one (must be the customer's), else the primary. */
  private recipientOf(
    phones: { phoneE164: string; isPrimary: boolean | null }[],
    requested: string | undefined,
  ): string {
    if (requested !== undefined) {
      const match = phones.find((x) => x.phoneE164 === requested);
      if (!match) {
        throw quotationRule(
          "phone_not_on_customer",
          "The number is not one of the customer's numbers",
        );
      }
      return match.phoneE164;
    }
    const primary = phones.find((x) => x.isPrimary === true);
    if (!primary) throw quotationRule("no_customer_phone", "The customer has no primary number");
    return primary.phoneE164;
  }

  /** Renders the customer model of the version. The HTML and the data are never logged. */
  private async render(p: Principal, q: QuotationCoreRow, v: VersionRow): Promise<Buffer> {
    const view = customerViewOf(q, v);
    const org = await this.prisma.organization.findUniqueOrThrow({
      where: { id: p.organizationId },
      select: {
        legalName: true,
        tradeName: true,
        contactPhone: true,
        contactEmail: true,
        website: true,
      },
    });
    const phone = await this.prisma.customerPhone.findFirst({
      where: { customerId: q.customerId, organizationId: p.organizationId, isPrimary: true },
      select: { phoneE164: true },
    });
    const model = buildQuotationPdfModel(view, org, phone?.phoneE164 ?? null);
    return this.renderer.render({
      html: renderQuotationHtml(model),
      headerTemplate: QUOTATION_PDF_HEADER_TEMPLATE,
      footerTemplate: renderQuotationFooter(model),
    });
  }

  private auditBase(p: Principal, meta: CrmMeta) {
    return {
      organizationId: p.organizationId,
      actorUserId: p.userId,
      actorIp: meta.ip,
      requestId: meta.requestId,
    };
  }
}
