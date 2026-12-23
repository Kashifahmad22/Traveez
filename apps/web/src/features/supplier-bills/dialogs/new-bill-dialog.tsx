import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router";
import type { BookingService, CurrentUser, SupplierFamily, SupplierSummary } from "@ghar/contracts";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useAuthenticatedUser } from "@/features/auth/use-auth";
import { useSupplierOptions } from "@/features/bookings/services/supplier-options";
import { todayInIst } from "@/features/payments/dates";
import { FAMILY_CONFIG } from "@/features/suppliers/family";
import { supplierBillsApi, type CreateSupplierBillBody } from "../api/supplier-bills-api";
import { supplierBillPath } from "../paths";
import { reachableSupplierFamilies } from "../permissions";
import { useBillWrite } from "../use-bill-write";
import { BillField, describedBy } from "./bill-field";
import {
  BILL_CURRENCY_OPTIONS,
  buildBillBody,
  emptyBillValues,
  type BillBookingContext,
  type BillFieldErrors,
  type BillFormValues,
} from "./bill-form";
import { BillMutationAlert } from "./mutation-alert";

/** The booking service the dialog was opened from (BOOK-002). Only its id, line, text and supplier are used. */
export type BillServiceRef = Pick<BookingService, "id" | "lineNo" | "description" | "supplier">;

export interface NewBillPrefill {
  bookingId: string;
  bookingNumber: string;
  service: BillServiceRef;
}

export interface NewBillDialogProps {
  prefill?: NewBillPrefill | undefined;
  onClose: () => void;
}

/**
 * New supplier bill (finance.create + sensitive.supplier_payments). Opened from the list, or from a booking service with
 * the booking and the service prefilled and the service's supplier preselected. On success the bill's detail opens with
 * a notice. The supplier list is the directory's own endpoints, one per family the caller can reach.
 */
export function NewBillDialog({ prefill, onClose }: NewBillDialogProps) {
  const user = useAuthenticatedUser();
  const navigate = useNavigate();
  const [today] = useState(() => todayInIst());
  const [values, setValues] = useState<BillFormValues>(() => ({
    ...emptyBillValues(today),
    supplierId: prefill?.service.supplier?.supplierId ?? "",
  }));
  const [errors, setErrors] = useState<BillFieldErrors>({});
  const context: BillBookingContext | undefined = prefill
    ? { bookingId: prefill.bookingId, bookingServiceId: prefill.service.id }
    : undefined;
  const isInr = values.currency === "INR";

  const write = useBillWrite(
    (body: CreateSupplierBillBody) => supplierBillsApi.create(body),
    (bill) => navigate(supplierBillPath(bill.id), { state: { notice: "Bill saved." } }),
  );

  const set = (field: keyof BillFormValues) => (event: { target: { value: string } }) =>
    setValues((prev) => ({ ...prev, [field]: event.target.value }));

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const built = buildBillBody(values, today, context);
    if (!built.ok) {
      setErrors(built.errors);
      return;
    }
    setErrors({});
    write.mutate(built.body);
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title="New supplier bill"
      description="Enter the supplier's bill as received. Bills are not edited later: a wrong bill is cancelled and entered again."
    >
      <form noValidate onSubmit={submit} className="space-y-4" aria-label="New supplier bill form">
        {prefill ? (
          <p className="rounded-md bg-muted p-3 text-sm text-foreground">
            Booking {prefill.bookingNumber}, service line {prefill.service.lineNo}:{" "}
            {prefill.service.description}
          </p>
        ) : null}
        <SupplierSelect
          user={user}
          value={values.supplierId}
          error={errors.supplierId}
          currentSupplier={prefill?.service.supplier ?? null}
          onChange={(supplierId) => setValues((prev) => ({ ...prev, supplierId }))}
        />
        <BillField id="bill-no" label="Bill number" error={errors.billNo}>
          <Input
            id="bill-no"
            maxLength={60}
            autoComplete="off"
            aria-invalid={errors.billNo ? true : undefined}
            aria-describedby={describedBy("bill-no", errors.billNo)}
            value={values.billNo}
            onChange={set("billNo")}
          />
        </BillField>
        <div className="grid gap-4 sm:grid-cols-2">
          <BillField id="bill-date" label="Bill date" error={errors.billDate}>
            <Input
              id="bill-date"
              type="date"
              aria-invalid={errors.billDate ? true : undefined}
              aria-describedby={describedBy("bill-date", errors.billDate)}
              value={values.billDate}
              onChange={set("billDate")}
            />
          </BillField>
          <BillField id="bill-due-date" label="Due date (optional)" error={errors.dueDate}>
            <Input
              id="bill-due-date"
              type="date"
              aria-invalid={errors.dueDate ? true : undefined}
              aria-describedby={describedBy("bill-due-date", errors.dueDate)}
              value={values.dueDate}
              onChange={set("dueDate")}
            />
          </BillField>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <BillField id="bill-currency" label="Currency" error={errors.currency}>
            <Select
              id="bill-currency"
              aria-invalid={errors.currency ? true : undefined}
              aria-describedby={describedBy("bill-currency", errors.currency)}
              value={values.currency}
              onChange={set("currency")}
            >
              {BILL_CURRENCY_OPTIONS.map((code) => (
                <option key={code} value={code}>
                  {code}
                </option>
              ))}
            </Select>
          </BillField>
          <BillField
            id="bill-amount"
            label="Amount"
            error={errors.amount}
            hint="Bill total in its currency, GST included."
          >
            <Input
              id="bill-amount"
              inputMode="decimal"
              autoComplete="off"
              placeholder="e.g. 20,000.00"
              aria-invalid={errors.amount ? true : undefined}
              aria-describedby={describedBy("bill-amount", errors.amount, true)}
              value={values.amount}
              onChange={set("amount")}
            />
          </BillField>
        </div>
        {isInr ? (
          <div className="space-y-3 rounded-md border border-border p-3">
            <BillField
              id="bill-gst"
              label="GST included"
              error={errors.gst}
              hint="Required for an INR bill. Enter 0 if there is none."
            >
              <Input
                id="bill-gst"
                inputMode="decimal"
                autoComplete="off"
                aria-invalid={errors.gst ? true : undefined}
                aria-describedby={describedBy("bill-gst", errors.gst, true)}
                value={values.gst}
                onChange={set("gst")}
              />
            </BillField>
            <label className="flex items-center gap-2 text-sm">
              <input
                id="bill-itc"
                type="checkbox"
                className="h-4 w-4 rounded border-border accent-accent"
                checked={values.itcEligible}
                onChange={(event) =>
                  setValues((prev) => ({ ...prev, itcEligible: event.target.checked }))
                }
              />
              ITC claimable
            </label>
          </div>
        ) : null}
        <BillField id="bill-notes" label="Notes (optional)" error={errors.notes}>
          <Textarea
            id="bill-notes"
            rows={2}
            aria-invalid={errors.notes ? true : undefined}
            aria-describedby={describedBy("bill-notes", errors.notes)}
            value={values.notes}
            onChange={set("notes")}
          />
        </BillField>
        <BillMutationAlert error={write.isError ? write.error : undefined} kind="other" />
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={write.isPending}>
            Cancel
          </Button>
          <Button type="submit" disabled={write.isPending}>
            {write.isPending ? "Saving..." : "Save bill"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/**
 * Supplier combobox fed by the directory lists the caller can reach, one optgroup per family. The service's own supplier
 * is kept as an option even when it is not in those lists, so a prefilled bill is never silently emptied.
 */
function SupplierSelect({
  user,
  value,
  error,
  currentSupplier,
  onChange,
}: {
  user: CurrentUser;
  value: string;
  error: string | undefined;
  currentSupplier: { supplierId: string; name: string } | null;
  onChange: (supplierId: string) => void;
}) {
  const reachable = reachableSupplierFamilies(user);
  const hotel = useSupplierOptions("hotel", reachable.includes("hotel"));
  const transport = useSupplierOptions("transport", reachable.includes("transport"));
  const other = useSupplierOptions("other", reachable.includes("other"));
  const byFamily: Record<SupplierFamily, typeof hotel> = { hotel, transport, other };
  const hint =
    reachable.length === 0 && !currentSupplier
      ? "You need access to the supplier directory to choose a supplier."
      : undefined;
  const loading = reachable.some((family) => byFamily[family].isPending);
  const failed = reachable.some((family) => byFamily[family].isError);
  const listed = new Set<string>();
  for (const family of reachable) {
    for (const item of byFamily[family].data?.items ?? []) listed.add(item.id);
  }
  const extra = currentSupplier && !listed.has(currentSupplier.supplierId) ? currentSupplier : null;
  const describe = [hint ? "bill-supplier-hint" : null, error ? "bill-supplier-error" : null]
    .filter(Boolean)
    .join(" ");

  return (
    <BillField id="bill-supplier" label="Supplier" error={error} hint={hint}>
      <Select
        id="bill-supplier"
        value={value}
        disabled={reachable.length === 0 && !currentSupplier}
        aria-invalid={error ? true : undefined}
        aria-describedby={describe || undefined}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="">Choose a supplier</option>
        {reachable.map((family) => (
          <optgroup key={family} label={FAMILY_CONFIG[family].title}>
            {(byFamily[family].data?.items ?? []).map((supplier: SupplierSummary) => (
              <option key={supplier.id} value={supplier.id}>
                {supplier.name}
              </option>
            ))}
          </optgroup>
        ))}
        {extra ? (
          <optgroup label="On this booking service">
            <option value={extra.supplierId}>{extra.name}</option>
          </optgroup>
        ) : null}
      </Select>
      {loading ? <p className="text-xs text-muted-foreground">Loading suppliers...</p> : null}
      {failed ? (
        <p className="text-xs text-danger">Suppliers could not be loaded. Close and try again.</p>
      ) : null}
    </BillField>
  );
}
