import type { FinanceRegister } from "@ghar/contracts";

export interface RegisterCopy {
  /** Card heading and the status notice ("Sales register downloaded."). */
  title: string;
  /** Lower-case name used in the button ("Download sales register CSV"). */
  name: string;
  description: string;
}

/** Copy for each register. Registers and their sensitive keys come from the contracts package. */
export const REGISTER_COPY: Readonly<Record<FinanceRegister, RegisterCopy>> = {
  "sales-register": {
    title: "Sales register",
    name: "sales register",
    description:
      "Invoices and credit notes dated in the range. Draft invoices are marked as drafts.",
  },
  "receipts-register": {
    title: "Receipts register",
    name: "receipts register",
    description:
      "Customer payments received in the range, with refunds and reversals as negative rows.",
  },
  "purchase-register": {
    title: "Purchase register",
    name: "purchase register",
    description:
      "Supplier bills dated in the range, including cancelled bills, with GST and settlement.",
  },
  "supplier-payments-register": {
    title: "Supplier payments register",
    name: "supplier payments register",
    description: "Supplier payments made in the range, with TDS and reversals as negative rows.",
  },
};
