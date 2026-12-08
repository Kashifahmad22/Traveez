import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  createInteractionRequestSchema,
  INTERACTION_DIRECTIONS,
  INTERACTION_TYPES,
  zodIssuesToFieldErrors,
  type CreateInteractionRequest,
} from "@ghar/contracts";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ApiError } from "@/lib/api/errors";
import { crmApi } from "../../api/crm-api";
import { applyFieldIssues, CrmField, fieldProps } from "../crm-field";
import { CHANNEL_LABELS, DIRECTION_LABELS } from "../crm-labels";
import { crmSaveMessage } from "../crm-messages";
import { crmKeys } from "../crm-query-keys";

const FIELDS = ["channel", "direction", "summary", "occurredAt"] as const;

interface InteractionFormValues {
  channel: string;
  direction: string;
  summary: string;
  /** datetime-local value in the browser's zone, converted to an instant on submit. */
  occurredAt: string;
}

type Issue = { path: string; message: string };

/** "YYYY-MM-DDTHH:mm" for an input, in the browser's local time (IST for staff in India). */
export function toLocalInputValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

/** Required-field copy here; format and "not in the future" rules come from the contract schema. */
function prepare(
  values: InteractionFormValues,
): { body: CreateInteractionRequest } | { issues: Issue[] } {
  const issues: Issue[] = [];
  if (!values.channel) issues.push({ path: "channel", message: "Choose how you were in touch." });
  if (!values.direction) issues.push({ path: "direction", message: "Choose inbound or outbound." });
  if (!values.summary.trim()) issues.push({ path: "summary", message: "Add a short summary." });
  const when = new Date(values.occurredAt);
  if (!values.occurredAt || Number.isNaN(when.getTime())) {
    issues.push({ path: "occurredAt", message: "Enter when this happened." });
  }
  if (issues.length > 0) return { issues };

  const parsed = createInteractionRequestSchema.safeParse({
    channel: values.channel,
    direction: values.direction,
    summary: values.summary.trim(),
    occurredAt: when.toISOString(),
  });
  return parsed.success ? { body: parsed.data } : { issues: zodIssuesToFieldErrors(parsed.error) };
}

/**
 * Logs one interaction. Interactions are immutable: there is no edit form, a correction is a new entry.
 * The occurred-at default is the moment the form opened (never a future time).
 */
export function InteractionForm({
  customerId,
  onDone,
  onCancel,
}: {
  customerId: string;
  onDone: () => void;
  onCancel: () => void;
}) {
  const queryClient = useQueryClient();
  const [defaultWhen] = useState(() => toLocalInputValue(new Date()));
  const form = useForm<InteractionFormValues>({
    defaultValues: { channel: "", direction: "", summary: "", occurredAt: defaultWhen },
  });
  const { register, formState, setError, handleSubmit } = form;
  const errors = formState.errors;
  const [formError, setFormError] = useState<string | undefined>();

  const log = useMutation({
    mutationFn: (body: CreateInteractionRequest) => crmApi.logInteraction(customerId, body),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: crmKeys.interactions(customerId) });
      void queryClient.invalidateQueries({ queryKey: crmKeys.timelinePrefix(customerId) });
      onDone();
    },
  });

  const onSubmit = handleSubmit(async (values) => {
    setFormError(undefined);
    const prepared = prepare(values);
    if ("issues" in prepared) {
      const unmatched = applyFieldIssues(prepared.issues, FIELDS, setError);
      setFormError(unmatched[0]);
      return;
    }
    try {
      await log.mutateAsync(prepared.body);
    } catch (error) {
      const unmatched =
        error instanceof ApiError ? applyFieldIssues(error.fieldErrors, FIELDS, setError) : [];
      setFormError(crmSaveMessage(error, undefined, unmatched[0]));
    }
  });

  const base = `interaction-${customerId}`;
  const channelId = `${base}-channel`;
  const directionId = `${base}-direction`;
  const summaryId = `${base}-summary`;
  const whenId = `${base}-when`;

  return (
    <form
      onSubmit={(event) => void onSubmit(event)}
      noValidate
      aria-label="Log interaction"
      className="space-y-4 rounded-md border border-border bg-muted/40 p-4"
    >
      <div className="grid gap-4 sm:grid-cols-3">
        <CrmField id={channelId} label="Channel" error={errors.channel?.message}>
          <Select {...fieldProps(channelId, errors.channel?.message)} {...register("channel")}>
            <option value="">Choose a channel</option>
            {INTERACTION_TYPES.map((value) => (
              <option key={value} value={value}>
                {CHANNEL_LABELS[value]}
              </option>
            ))}
          </Select>
        </CrmField>
        <CrmField id={directionId} label="Direction" error={errors.direction?.message}>
          <Select
            {...fieldProps(directionId, errors.direction?.message)}
            {...register("direction")}
          >
            <option value="">Choose a direction</option>
            {INTERACTION_DIRECTIONS.map((value) => (
              <option key={value} value={value}>
                {DIRECTION_LABELS[value]}
              </option>
            ))}
          </Select>
        </CrmField>
        <CrmField id={whenId} label="When" error={errors.occurredAt?.message}>
          <Input
            {...fieldProps(whenId, errors.occurredAt?.message)}
            type="datetime-local"
            {...register("occurredAt")}
          />
        </CrmField>
      </div>
      <CrmField id={summaryId} label="Summary" error={errors.summary?.message}>
        <Textarea
          {...fieldProps(summaryId, errors.summary?.message)}
          placeholder="What was discussed, and what happens next"
          {...register("summary")}
        />
      </CrmField>
      {formError ? (
        <p role="alert" className="text-sm text-danger">
          {formError}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-3">
        <Button type="submit" disabled={log.isPending}>
          {log.isPending ? "Saving..." : "Log interaction"}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
