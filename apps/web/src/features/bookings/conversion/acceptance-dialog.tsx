import { zodResolver } from "@hookform/resolvers/zod";
import { useQuery } from "@tanstack/react-query";
import { ACCEPTANCE_CHANNELS, type QuotationDetail } from "@ghar/contracts";
import { useState } from "react";
import { useForm, useWatch, type Resolver } from "react-hook-form";
import { ApiErrorView } from "@/components/states/api-error-view";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { quotationsApi } from "@/features/quotations/api/quotations-api";
import { formatPaiseInr } from "@/features/quotations/money";
import { quotationKeys } from "@/features/quotations/query-keys";
import { ACCEPTANCE_CHANNEL_LABELS } from "../labels";
import { bookingMutationMessage } from "../messages";
import {
  acceptanceFormSchema,
  buildCreateBookingBody,
  toIstDateTimeLocal,
  type AcceptanceFormInput,
  type AcceptanceFormValues,
} from "./acceptance-values";
import { useConvertToBooking } from "./use-convert-to-booking";

export const ACCEPTANCE_DISCLAIMER =
  "Sharing on WhatsApp is not acceptance. Record it only when the customer has told you they accept this version.";

interface AcceptanceDialogProps {
  quotation: QuotationDetail;
  versionNo: number;
  onClose: () => void;
}

/**
 * Records the customer's acceptance of one approved version and creates the booking. The grand total shown is
 * the one the version returns; nothing is recalculated here. The API decides every rule (422 codes in messages).
 */
export function AcceptanceDialog({ quotation, versionNo, onClose }: AcceptanceDialogProps) {
  const version = useQuery({
    queryKey: quotationKeys.version(quotation.id, versionNo),
    queryFn: ({ signal }) => quotationsApi.getVersion(quotation.id, versionNo, signal),
  });
  const grandTotal = version.data?.pricing?.totals.grandTotalPaise;
  const convert = useConvertToBooking();
  const [now] = useState(() => new Date());
  const form = useForm<AcceptanceFormInput, unknown, AcceptanceFormValues>({
    resolver: zodResolver(acceptanceFormSchema) as Resolver<
      AcceptanceFormInput,
      unknown,
      AcceptanceFormValues
    >,
    defaultValues: {
      acceptedAt: toIstDateTimeLocal(now),
      channel: "",
      note: "",
      customerConfirmed: false,
    },
  });
  const confirmed = useWatch({ control: form.control, name: "customerConfirmed" });
  const errors = form.formState.errors;
  const [submitError, setSubmitError] = useState<unknown>(undefined);

  const submit = form.handleSubmit((values) => {
    setSubmitError(undefined);
    convert.mutate(buildCreateBookingBody(values, quotation.id, versionNo), {
      onError: (error) => setSubmitError(error),
    });
  });

  return (
    <Dialog
      open
      onClose={onClose}
      title="Record acceptance and create booking"
      description={`Quotation ${quotation.number}, version ${versionNo}`}
      size="lg"
    >
      <div className="space-y-5">
        <p className="rounded-md bg-muted p-3 text-sm text-foreground">
          You are recording that the customer accepted quotation {quotation.number}, version{" "}
          {versionNo}, with a grand total of{" "}
          {grandTotal !== undefined ? (
            <span className="font-medium">{formatPaiseInr(grandTotal)}</span>
          ) : version.isPending ? (
            "loading"
          ) : (
            "not priced"
          )}
          .
        </p>
        {version.isError ? (
          <ApiErrorView error={version.error} onRetry={() => void version.refetch()} />
        ) : null}
        <p className="text-sm text-muted-foreground">{ACCEPTANCE_DISCLAIMER}</p>

        <form noValidate onSubmit={submit} className="space-y-4" aria-label="Customer acceptance">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="acceptance-at">Accepted at (IST)</Label>
              <Input
                id="acceptance-at"
                type="datetime-local"
                max={toIstDateTimeLocal(now)}
                aria-invalid={errors.acceptedAt ? true : undefined}
                aria-describedby="acceptance-at-error"
                {...form.register("acceptedAt")}
              />
              <FieldError id="acceptance-at-error" message={errors.acceptedAt?.message} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="acceptance-channel">How did the customer accept?</Label>
              <Select
                id="acceptance-channel"
                aria-invalid={errors.channel ? true : undefined}
                aria-describedby="acceptance-channel-error"
                {...form.register("channel")}
              >
                <option value="">Choose a channel</option>
                {ACCEPTANCE_CHANNELS.map((channel) => (
                  <option key={channel} value={channel}>
                    {ACCEPTANCE_CHANNEL_LABELS[channel]}
                  </option>
                ))}
              </Select>
              <FieldError id="acceptance-channel-error" message={errors.channel?.message} />
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="acceptance-note">Note (optional)</Label>
            <Textarea
              id="acceptance-note"
              maxLength={1000}
              rows={3}
              aria-invalid={errors.note ? true : undefined}
              aria-describedby="acceptance-note-error"
              {...form.register("note")}
            />
            <FieldError id="acceptance-note-error" message={errors.note?.message} />
          </div>
          <div className="flex items-start gap-2">
            <input
              id="acceptance-confirmed"
              type="checkbox"
              className="mt-1 h-4 w-4 accent-accent"
              aria-invalid={errors.customerConfirmed ? true : undefined}
              aria-describedby="acceptance-confirmed-error"
              {...form.register("customerConfirmed")}
            />
            <div className="space-y-1">
              <Label htmlFor="acceptance-confirmed">
                The customer has confirmed they accept this version
              </Label>
              <FieldError
                id="acceptance-confirmed-error"
                message={errors.customerConfirmed?.message}
              />
            </div>
          </div>

          {submitError !== undefined ? (
            <p role="alert" className="text-sm text-danger">
              {bookingMutationMessage(submitError)}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!confirmed || convert.isPending}>
              {convert.isPending ? "Creating booking..." : "Record acceptance and create booking"}
            </Button>
          </div>
        </form>
      </div>
    </Dialog>
  );
}
