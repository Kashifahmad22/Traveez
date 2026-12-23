import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import type { GstRegistration } from "@ghar/contracts";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { invoiceWriteMessage } from "@/features/invoices/messages";
import { InvoiceAlert, InvoiceField } from "@/features/invoices/shared/form-parts";
import { invoiceKeys } from "@/features/invoices/query-keys";
import { gstRegistrationsApi, GST_REGISTRATIONS_KEY } from "./gst-api";
import {
  buildGstAddressBody,
  emptyGstAddressValues,
  gstAddressFormSchema,
  type GstAddressValues,
} from "./gst-address-form";
import { registrationLabel } from "./registration-label";

export interface GstAddressDialogProps {
  registration: GstRegistration;
  onSaved: () => void;
  onClose: () => void;
}

/**
 * Sets the address of a GST registration (append-only history on the server; the latest is used on invoices). Only
 * mounted for gst.edit holders. The API decides; the form checks shape only.
 */
export function GstAddressDialog({ registration, onSaved, onClose }: GstAddressDialogProps) {
  const queryClient = useQueryClient();
  const form = useForm<GstAddressValues>({
    resolver: zodResolver(gstAddressFormSchema),
    defaultValues: registration.address
      ? {
          line1: registration.address.line1,
          line2: registration.address.line2 ?? "",
          city: registration.address.city,
          pincode: registration.address.pincode,
          reason: "",
        }
      : emptyGstAddressValues(),
  });
  const errors = form.formState.errors;
  const write = useMutation({
    mutationFn: (values: GstAddressValues) =>
      gstRegistrationsApi.setAddress(registration.id, buildGstAddressBody(values)),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: GST_REGISTRATIONS_KEY });
      void queryClient.invalidateQueries({ queryKey: invoiceKeys.all });
      onSaved();
    },
  });
  const submit = form.handleSubmit((values) => write.mutate(values));

  return (
    <Dialog
      open
      onClose={onClose}
      title="Registration address"
      description={`${registrationLabel(registration)}. Invoices use the latest address saved here.`}
      size="lg"
    >
      <form noValidate onSubmit={submit} className="space-y-4" aria-label="Registration address">
        <InvoiceField id="gst-line1" label="Address line 1" error={errors.line1?.message}>
          <Input
            id="gst-line1"
            autoComplete="address-line1"
            aria-invalid={errors.line1 ? true : undefined}
            aria-describedby={errors.line1 ? "gst-line1-error" : undefined}
            {...form.register("line1")}
          />
        </InvoiceField>
        <InvoiceField
          id="gst-line2"
          label="Address line 2 (optional)"
          error={errors.line2?.message}
        >
          <Input id="gst-line2" autoComplete="address-line2" {...form.register("line2")} />
        </InvoiceField>
        <InvoiceField id="gst-city" label="City" error={errors.city?.message}>
          <Input
            id="gst-city"
            autoComplete="address-level2"
            aria-invalid={errors.city ? true : undefined}
            aria-describedby={errors.city ? "gst-city-error" : undefined}
            {...form.register("city")}
          />
        </InvoiceField>
        <InvoiceField id="gst-pincode" label="PIN code" error={errors.pincode?.message}>
          <Input
            id="gst-pincode"
            inputMode="numeric"
            autoComplete="postal-code"
            aria-invalid={errors.pincode ? true : undefined}
            aria-describedby={errors.pincode ? "gst-pincode-error" : undefined}
            {...form.register("pincode")}
          />
        </InvoiceField>
        <InvoiceField id="gst-reason" label="Reason" error={errors.reason?.message}>
          <Textarea
            id="gst-reason"
            rows={2}
            aria-invalid={errors.reason ? true : undefined}
            aria-describedby={errors.reason ? "gst-reason-error" : undefined}
            {...form.register("reason")}
          />
        </InvoiceField>
        <InvoiceAlert message={write.isError ? invoiceWriteMessage(write.error) : undefined} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={write.isPending}>
            Cancel
          </Button>
          <Button type="submit" disabled={write.isPending}>
            {write.isPending ? "Saving..." : "Save address"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
