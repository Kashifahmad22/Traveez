import { zodResolver } from "@hookform/resolvers/zod";
import { MAX_INSTALMENTS, type BookingSchedule } from "@ghar/contracts";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useFieldArray, useForm, useWatch } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FieldError } from "@/components/ui/field-error";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { formatPaiseInr } from "@/features/quotations/money";
import { isApiError } from "@/lib/api/errors";
import { scheduleMutationMessage } from "../messages";
import { scheduleKeys } from "../query-keys";
import { useScheduleWrite } from "../use-schedule-write";
import { InstalmentRow } from "./instalment-row";
import {
  buildSetScheduleBody,
  EMPTY_ROW,
  rowsFromSchedule,
  scheduleFormSchema,
  scheduleGuidance,
  type ScheduleFormValues,
  type ScheduleGuidance,
} from "./schedule-form";

export interface EditScheduleDialogProps {
  bookingId: string;
  schedule: BookingSchedule;
  onClose: () => void;
}

/**
 * Sets the first instalment schedule of a booking, or revises the current one (D-080). Mounted only while open:
 * the revision it edits is captured at open, so a refetch under the dialog never changes what is submitted.
 * The server decides the total, cancellation and "unchanged"; the guidance line is arithmetic on what is typed.
 */
export function EditScheduleDialog({ bookingId, schedule, onClose }: EditScheduleDialogProps) {
  const current = schedule.current;
  const revising = current !== null;
  const [baseRevision] = useState(() => current?.revision ?? 0);
  const [formSchema] = useState(() => scheduleFormSchema(revising));
  const form = useForm<ScheduleFormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: { rows: rowsFromSchedule(current), reason: "" },
  });
  const { fields, append, remove, move } = useFieldArray({ control: form.control, name: "rows" });
  const watchedRows = useWatch({ control: form.control, name: "rows" });
  const errors = form.formState.errors;
  const rowsError = (errors.rows as { message?: string } | undefined)?.message;
  const write = useScheduleWrite(bookingId);
  const queryClient = useQueryClient();

  const guidance = scheduleGuidance(schedule.totalPaise, watchedRows ?? []);
  const writeError = write.isError ? write.error : undefined;
  const isConflict = isApiError(writeError) && writeError.status === 409;

  const submit = form.handleSubmit((values) => {
    write.mutate(buildSetScheduleBody(values, baseRevision, revising), {
      onSuccess: () => onClose(),
    });
  });

  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={revising ? "Revise instalment schedule" : "Set instalment schedule"}
      description={`Booking ${schedule.bookingNumber}. Instalments must add up to the booking total of ${formatPaiseInr(schedule.totalPaise)}.`}
    >
      <form noValidate onSubmit={submit} className="space-y-4" aria-label="Instalment schedule">
        <div className="space-y-3">
          {fields.map((field, index) => (
            <InstalmentRow
              key={field.id}
              index={index}
              count={fields.length}
              register={form.register}
              errors={{
                label: errors.rows?.[index]?.label?.message,
                dueDate: errors.rows?.[index]?.dueDate?.message,
                amount: errors.rows?.[index]?.amount?.message,
              }}
              onMoveUp={() => move(index, index - 1)}
              onMoveDown={() => move(index, index + 1)}
              onRemove={() => remove(index)}
            />
          ))}
          <FieldError id="schedule-rows-error" message={rowsError} />
          <Button
            type="button"
            variant="outline"
            disabled={fields.length >= MAX_INSTALMENTS}
            onClick={() => append({ ...EMPTY_ROW })}
          >
            Add instalment
          </Button>
          {fields.length >= MAX_INSTALMENTS ? (
            <p className="text-xs text-muted-foreground">
              A schedule can have at most {MAX_INSTALMENTS} instalments.
            </p>
          ) : null}
        </div>

        <GuidanceLine guidance={guidance} totalPaise={schedule.totalPaise} />

        {revising ? (
          <div className="space-y-2">
            <Label htmlFor="schedule-reason">Reason for the revision</Label>
            <Textarea
              id="schedule-reason"
              rows={2}
              aria-invalid={errors.reason ? true : undefined}
              aria-describedby={errors.reason ? "schedule-reason-error" : "schedule-reason-hint"}
              {...form.register("reason")}
            />
            <p id="schedule-reason-hint" className="text-xs text-muted-foreground">
              Kept with the revision in the history. At least 5 characters.
            </p>
            <FieldError id="schedule-reason-error" message={errors.reason?.message} />
          </div>
        ) : null}

        {writeError ? (
          <div
            role="alert"
            className="space-y-2 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-danger"
          >
            <p>{scheduleMutationMessage(writeError, schedule.totalPaise)}</p>
            {isConflict ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  void queryClient.invalidateQueries({ queryKey: scheduleKeys.booking(bookingId) })
                }
              >
                Reload schedule
              </Button>
            ) : null}
          </div>
        ) : null}

        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={write.isPending}>
            Cancel
          </Button>
          <Button type="submit" disabled={write.isPending}>
            {write.isPending ? "Saving..." : "Save schedule"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/** Guidance only: the running difference against the booking total, in plain words. */
function GuidanceLine({
  guidance,
  totalPaise,
}: {
  guidance: ScheduleGuidance;
  totalPaise: string;
}) {
  const total = formatPaiseInr(totalPaise);
  const amount = formatPaiseInr(guidance.amountPaise);
  let text: string;
  if (guidance.kind === "matches") text = `The instalments match the booking total of ${total}.`;
  else if (guidance.kind === "short") text = `${amount} still to allocate, out of ${total}.`;
  else text = `${amount} more than the booking total of ${total}.`;
  return (
    <p role="status" className="text-sm text-foreground">
      {text}
      {guidance.unreadable > 0 ? " Some amounts are not complete yet." : null}
    </p>
  );
}
