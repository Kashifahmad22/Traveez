import { describe, expect, it } from "vitest";
import {
  QUOTATION_ROUTES,
  QUOTATION_SHARE_STATUSES,
  QUOTATION_WHATSAPP_ATTACH_NOTICE,
  createWhatsappShareRequestSchema,
  generateQuotationPdfResultSchema,
  isQuotationExpired,
  maskPhone,
  quotationShareListSchema,
  quotationSharingSchema,
  whatsappClickToChatLink,
  whatsappShareResultSchema,
} from "./index.js";

const ID = "0190a0b0-0000-7000-8000-000000000001";
const SHA = "a".repeat(64);
const emp = { employeeId: ID, name: "Asha" };
const pdf = {
  versionNo: 2,
  templateVersion: "quotation-pdf/1",
  sha256: SHA,
  sizeBytes: 48211,
  createdAt: "2026-12-09T10:00:00.000Z",
  createdBy: emp,
};
const share = {
  id: ID,
  versionNo: 2,
  channel: "WHATSAPP",
  method: "MANUAL_CLICK_TO_CHAT",
  recipientPhoneMasked: "+91******3210",
  status: "LINK_GENERATED",
  createdAt: "2026-12-09T10:01:00.000Z",
  createdBy: emp,
  markedSharedAt: null,
  markedSharedBy: null,
};

describe("QUO-002 sharing contract", () => {
  it("has no delivery-like status: only a generated link or the employee's own confirmation", () => {
    expect(QUOTATION_SHARE_STATUSES).toEqual(["LINK_GENERATED", "MARKED_SHARED"]);
    for (const s of QUOTATION_SHARE_STATUSES) expect(s).not.toMatch(/DELIVER|READ|SENT/);
  });

  it("builds a wa.me link from E.164 digits with the message URL-encoded", () => {
    const link = whatsappClickToChatLink("+919876543210", "Dear Ravi & family,\nQ-2026-0001");
    expect(link).toBe(
      "https://wa.me/919876543210?text=Dear%20Ravi%20%26%20family%2C%0AQ-2026-0001",
    );
  });

  it("refuses a link for a non-E.164 number", () => {
    expect(() => whatsappClickToChatLink("9876543210", "x")).toThrow();
  });

  it("masks all but the country code and last four digits", () => {
    expect(maskPhone("+919876543210")).toBe("+91******3210");
    expect(maskPhone("+14155550123")).toBe("+1******0123");
  });

  it("treats a version as expired only after its validity date (Asia/Kolkata today)", () => {
    expect(isQuotationExpired(null, "2026-12-09")).toBe(false);
    expect(isQuotationExpired("2026-12-09", "2026-12-09")).toBe(false);
    expect(isQuotationExpired("2026-12-08", "2026-12-09")).toBe(true);
  });

  it("says plainly that click-to-chat does not attach the PDF", () => {
    expect(QUOTATION_WHATSAPP_ATTACH_NOTICE).toMatch(/attach/i);
    expect(QUOTATION_WHATSAPP_ATTACH_NOTICE).toMatch(/not|cannot/i);
  });

  it("accepts the documented PDF, share and sharing shapes and rejects extra keys", () => {
    expect(generateQuotationPdfResultSchema.parse({ pdf, created: true }).pdf.sha256).toBe(SHA);
    expect(
      generateQuotationPdfResultSchema.safeParse({ pdf: { ...pdf, content: "x" }, created: true })
        .success,
    ).toBe(false);
    expect(quotationShareListSchema.parse({ items: [share] }).items).toHaveLength(1);
    expect(
      quotationShareListSchema.safeParse({ items: [{ ...share, recipientPhoneE164: "+91" }] })
        .success,
    ).toBe(false);
    expect(
      whatsappShareResultSchema.parse({
        share,
        waLink: "https://wa.me/919876543210?text=Hi",
        message: "Hi",
        attachmentNotice: QUOTATION_WHATSAPP_ATTACH_NOTICE,
      }).share.status,
    ).toBe("LINK_GENERATED");
    expect(
      whatsappShareResultSchema.safeParse({
        share,
        waLink: "https://evil.example/919876543210",
        message: "Hi",
        attachmentNotice: QUOTATION_WHATSAPP_ATTACH_NOTICE,
      }).success,
    ).toBe(false);
    expect(
      quotationSharingSchema.parse({
        versionNo: 2,
        validUntil: null,
        expired: false,
        pdf: null,
        canShare: false,
      }).versionNo,
    ).toBe(2);
  });

  it("share request takes an optional E.164 number of the customer and nothing else", () => {
    expect(createWhatsappShareRequestSchema.parse({})).toEqual({});
    expect(createWhatsappShareRequestSchema.parse({ phoneE164: "+919876543210" }).phoneE164).toBe(
      "+919876543210",
    );
    expect(createWhatsappShareRequestSchema.safeParse({ phoneE164: "98765" }).success).toBe(false);
    expect(createWhatsappShareRequestSchema.safeParse({ message: "custom" }).success).toBe(false);
  });

  it("declares the five new routes with view for PDFs and history, edit for sharing", () => {
    const find = (m: string, p: string) =>
      QUOTATION_ROUTES.find((r) => r.method === m && r.path === p)?.permission;
    expect(find("POST", "/quotations/:id/versions/:versionNo/pdf")).toBe("quotations.view");
    expect(find("GET", "/quotations/:id/versions/:versionNo/pdf")).toBe("quotations.view");
    expect(find("GET", "/quotations/:id/shares")).toBe("quotations.view");
    expect(find("POST", "/quotations/:id/versions/:versionNo/shares/whatsapp")).toBe(
      "quotations.edit",
    );
    expect(find("POST", "/quotations/:id/shares/:shareId/mark-shared")).toBe("quotations.edit");
  });
});
