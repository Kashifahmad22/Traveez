import { zodResolver } from "@hookform/resolvers/zod";
import {
  updateBookingServiceRequestSchema,
  type BookingService,
  type SupplierFamily,
  type UpdateBookingServiceRequest,
} from "@ghar/contracts";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { bookingServicesApi } from "./booking-services-api";
import { SERVICE_CATEGORY_LABELS } from "./labels";
import { SUPPLIER_HINT_NO_ACCESS } from "./messages";
import { ServiceWriteAlert } from "./service-write-alert";
import { useSupplierOptions } from "./supplier-options";
import { useServiceWrite } from "./use-service-write";

const NOTES_MAX = 2000;
const DATE_PATTERN = /^(\d{4}-\d{2}-\d{2})?$/;

const formSchema = z
  .object({
    supplierId: z.string(),
    serviceStart: z.string().regex(DATE_PATTERN, "Enter a valid date."),
    serviceEnd: z.string().regex(DATE_PATTERN, "Enter a valid date."),
    notes: z
      .string()
      .max(NOTES_MAX, `Keep the notes under ${NOTES_MAX.toLocaleString("en-IN")} characters.`),
  })
  .superRefine((values, ctx) => {
    if (values.serviceStart && values.serviceEnd && values.serviceEnd < values.serviceStart) {
      ctx.addIssue({ code: "custom", path: ["serviceEnd"], message: "Ends before it starts." });
    }
  });
export type ServiceFormValues = z.infer<typeof formSchema>;

/** The picker's options, with the service's current supplier kept even when it is no longer listed. */
function supplierChoicesFor(
  service: BookingService,
  items: readonly { id: string; name: string }[],
): { id: string; name: string }[] {
  const choices = items.map((item) => ({ id: item.id, name: item.name }));
  const current = service.supplier;
  if (current && !choices.some((choice) => choice.id === current.supplierId)) {
    choices.unshift({ id: current.supplierId, name: current.name });
  }
  return choices;
}

function nullable(text: string): string | null {
  const trimmed = text.trim();
  return trimmed === "" ? null : trimmed;
}

/**
 * The PATCH body: only the changed fields plus expectedVersion. The supplier is left out entirely when the caller
 * cannot list its family (`supplierEditable` false). Returns null when nothing changed. Exported for tests.
 */
export function servicePatch(
  service: Pick<BookingService, "version" | "supplier" | "serviceStart" | "serviceEnd" | "notes">,
  values: ServiceFormValues,
  supplierEditable: boolean,
): UpdateBookingServiceRequest | null {
  const changed: Partial<
    Record<"supplierId" | "serviceStart" | "serviceEnd" | "notes", string | null>
  > = {};
  if (supplierEditable) {
    const next = nullable(values.supplierId);
    if (next !== (service.supplier?.supplierId ?? null)) changed.supplierId = next;
  }
  const start = nullable(values.serviceStart);
  if (start !== service.serviceStart) changed.serviceStart = start;
  const end = nullable(values.serviceEnd);
  if (end !== service.serviceEnd) changed.serviceEnd = end;
  const notes = nullable(values.notes);
  if (notes !== service.notes) changed.notes = notes;
  if (Object.keys(changed).length === 0) return null;
  return updateBookingServiceRequestSchema.parse({ expectedVersion: service.version, ...changed });
}

interface EditServiceDialogProps {
  bookingId: string;
  service: BookingService;
  supplierFamily: SupplierFamily;
  /** Whether the caller can list the service's supplier family. */
  supplierEditable: boolean;
  onClose: () => void;
  onDone: () => void;
}

/** Edit a service's supplier, dates and notes. Sends only what changed, with the version the form opened with. */
export function EditServiceDialog(props: EditServiceDialogProps) {
  const { bookingId, service, supplierFamily, supplierEditable, onClose, onDone } = props;
  const options = useSupplierOptions(supplierFamily, supplierEditable);
  const save = useServiceWrite(
    bookingId,
    (body: UpdateBookingServiceRequest) => bookingServicesApi.update(bookingId, service.id, body),
    () => onDone(),
  );
  const form = useForm<ServiceFormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      supplierId: service.supplier?.supplierId ?? "",
      serviceStart: service.serviceStart ?? "",
      serviceEnd: service.serviceEnd ?? "",
      notes: service.notes ?? "",
    },
  });
  const errors = form.formState.errors;
  const [noChange, setNoChange] = useState(false);

  const submit = form.handleSubmit((values) => {
    const body = servicePatch(service, values, supplierEditable);
    if (body === null) {
      setNoChange(true);
      return;
    }
    setNoChange(false);
    save.mutate(body);
  });

  const id = (field: string) => `svc-${service.id}-${field}`;
  const supplierChoices = supplierChoicesFor(service, options.data?.items ?? []);

  return (
    <Dialog
      open
      onClose={onClose}
      title="Edit service"
      description={`Line ${service.lineNo}: ${SERVICE_CATEGORY_LABELS[service.category]}, ${service.description}`}
    >
      <form noValidate onSubmit={submit} className="space-y-4" aria-label="Edit service">
        {supplierEditable ? (
          <div className="space-y-2">
            <Label htmlFor={id("supplier")}>Supplier</Label>
            <Select
              id={id("supplier")}
              disabled={options.isPending || options.isError}
              {...form.register("supplierId")}
            >
              <option value="">No supplier</option>
              {supplierChoices.map((choice) => (
                <option key={choice.id} value={choice.id}>
                  {choice.name}
                </option>
              ))}
            </Select>
            {options.isPending ? (
              <p className="text-xs text-muted-foreground">Loading suppliers...</p>
            ) : null}
            {options.isError ? (
              <p className="text-xs text-danger">
                Suppliers could not be loaded. Close and try again.
              </p>
            ) : null}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">{SUPPLIER_HINT_NO_ACCESS}</p>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor={id("start")}>Service start</Label>
            <Input
              id={id("start")}
              type="date"
              aria-invalid={errors.serviceStart ? true : undefined}
              aria-describedby={`${id("start")}-error`}
              {...form.register("serviceStart")}
            />
            <FieldError id={`${id("start")}-error`} message={errors.serviceStart?.message} />
          </div>
          <div className="space-y-2">
            <Label htmlFor={id("end")}>Service end</Label>
            <Input
              id={id("end")}
              type="date"
              aria-invalid={errors.serviceEnd ? true : undefined}
              aria-describedby={`${id("end")}-error`}
              {...form.register("serviceEnd")}
            />
            <FieldError id={`${id("end")}-error`} message={errors.serviceEnd?.message} />
          </div>
        </div>

        <div className="space-y-2">
          <Label htmlFor={id("notes")}>Notes</Label>
          <Textarea
            id={id("notes")}
            rows={3}
            maxLength={NOTES_MAX}
            aria-invalid={errors.notes ? true : undefined}
            aria-describedby={`${id("notes")}-error`}
            {...form.register("notes")}
          />
          <FieldError id={`${id("notes")}-error`} message={errors.notes?.message} />
        </div>

        {noChange ? <p className="text-sm text-muted-foreground">No changes to save.</p> : null}
        {save.isError ? <ServiceWriteAlert error={save.error} bookingId={bookingId} /> : null}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Back
          </Button>
          <Button type="submit" disabled={save.isPending}>
            {save.isPending ? "Saving..." : "Save changes"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
