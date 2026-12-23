import { parseMinor, type IssueCreditNoteRequest, type IssueInvoiceRequest } from "@ghar/contracts";
import { z } from "zod";
import { parseRupeesToPaise } from "@/features/quotations/money";
import { isValidCalendarDate } from "@/features/payments/dates";

/** The billing address as typed. Empty fields are left out of the request, never sent as "". */
export interface BillingAddressValues {
  line1: string;
  line2: string;
  city: string;
  stateCode: string;
  pincode: string;
}

export interface IssueInvoiceValues extends BillingAddressValues {
  invoiceDate: string;
}

export type IssueInvoiceBody = Omit<IssueInvoiceRequest, "idempotencyKey">;

export function emptyIssueInvoiceValues(today: string): IssueInvoiceValues {
  return { invoiceDate: today, line1: "", line2: "", city: "", stateCode: "", pincode: "" };
}

const PIN = /^[1-9][0-9]{5}$/;

/** True once any address field has text: the address then needs its required parts. */
export function hasAddressInput(values: BillingAddressValues): boolean {
  return [values.line1, values.line2, values.city, values.stateCode, values.pincode].some(
    (v) => v.trim() !== "",
  );
}

/**
 * Client-side shape checks. The customer's GSTIN is not on the booking page, so the address is optional here; when
 * any part is typed the line, city and PIN are required. The server decides whether the customer needs one
 * (billing_address_required).
 */
export function issueInvoiceFormSchema(today: string) {
  return z
    .object({
      invoiceDate: z.string().superRefine((value, ctx) => {
        if (!isValidCalendarDate(value))
          ctx.addIssue({ code: "custom", message: "Enter a valid date." });
        else if (value > today)
          ctx.addIssue({ code: "custom", message: "The invoice date cannot be in the future." });
      }),
      line1: z.string().trim().max(120, "Keep this to 120 characters."),
      line2: z.string().trim().max(120, "Keep this to 120 characters."),
      city: z.string().trim().max(60, "Keep the city to 60 characters."),
      stateCode: z.string(),
      pincode: z.string().trim(),
    })
    .superRefine((values, ctx) => {
      if (!hasAddressInput(values)) return;
      if (values.line1.trim() === "") {
        ctx.addIssue({ code: "custom", path: ["line1"], message: "Enter the address line 1." });
      }
      if (values.city.trim() === "") {
        ctx.addIssue({ code: "custom", path: ["city"], message: "Enter the city." });
      }
      if (!PIN.test(values.pincode.trim())) {
        ctx.addIssue({ code: "custom", path: ["pincode"], message: "PIN code is 6 digits." });
      }
    });
}

/** The address object for the request, or undefined when no address was typed. */
export function buildBillingAddress(values: BillingAddressValues) {
  if (!hasAddressInput(values)) return undefined;
  const line2 = values.line2.trim();
  const stateCode = values.stateCode.trim();
  return {
    line1: values.line1.trim(),
    ...(line2 === "" ? {} : { line2 }),
    city: values.city.trim(),
    ...(stateCode === "" ? {} : { stateCode }),
    pincode: values.pincode.trim(),
  };
}

export function buildIssueInvoiceBody(values: IssueInvoiceValues): IssueInvoiceBody {
  const billingAddress = buildBillingAddress(values);
  return {
    invoiceDate: values.invoiceDate,
    ...(billingAddress ? { billingAddress } : {}),
  };
}

// ---- Credit notes ----------------------------------------------------------------------------

export type CreditKind = "FULL" | "PARTIAL";

export interface CreditNoteValues {
  kind: CreditKind;
  /** Rupees text, incl. GST. Used for PARTIAL only. */
  amount: string;
  noteDate: string;
  reason: string;
}

export type CreditNoteBody = Omit<IssueCreditNoteRequest, "idempotencyKey">;

export function emptyCreditNoteValues(today: string): CreditNoteValues {
  return { kind: "FULL", amount: "", noteDate: today, reason: "" };
}

/**
 * Client-side checks: the amount (PARTIAL only) must be a rupee amount above zero, the date is valid and not in
 * the future, and the reason is 5 to 500 characters. The balance and the date-before-invoice rules are the server's.
 */
export function creditNoteFormSchema(today: string) {
  return z
    .object({
      kind: z.enum(["FULL", "PARTIAL"]),
      amount: z.string(),
      noteDate: z.string().superRefine((value, ctx) => {
        if (!isValidCalendarDate(value))
          ctx.addIssue({ code: "custom", message: "Enter a valid date." });
        else if (value > today)
          ctx.addIssue({ code: "custom", message: "The note date cannot be in the future." });
      }),
      reason: z
        .string()
        .trim()
        .min(5, "Give a reason of at least 5 characters.")
        .max(500, "Keep the reason to 500 characters."),
    })
    .superRefine((values, ctx) => {
      if (values.kind !== "PARTIAL") return;
      const parsed = parseRupeesToPaise(values.amount);
      if (!parsed.ok) {
        ctx.addIssue({ code: "custom", path: ["amount"], message: parsed.message });
      } else if (parseMinor(parsed.value) === 0n) {
        ctx.addIssue({
          code: "custom",
          path: ["amount"],
          message: "The amount must be more than zero.",
        });
      }
    });
}

/** Request body. FULL takes no amount; PARTIAL sends the amount as integer paise text. */
export function buildCreditNoteBody(values: CreditNoteValues): CreditNoteBody {
  const reason = values.reason.trim();
  if (values.kind === "FULL") {
    return { kind: "FULL", noteDate: values.noteDate, reason };
  }
  const amount = parseRupeesToPaise(values.amount);
  if (!amount.ok) throw new Error("buildCreditNoteBody called with an unvalidated amount");
  return { kind: "PARTIAL", amountPaise: amount.value, noteDate: values.noteDate, reason };
}
