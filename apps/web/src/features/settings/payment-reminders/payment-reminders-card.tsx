import {
  hasPermission,
  permissionKey,
  type PaymentReminderSettings,
  type UpdatePaymentReminderSettingsRequest,
} from "@ghar/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { ApiErrorView } from "@/components/states/api-error-view";
import { LoadingState } from "@/components/states/loading-state";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { isVersionConflict } from "@/features/admin/access/access-action-errors";
import { mutationErrorMessage } from "@/features/admin/api-messages";
import { useAuthenticatedUser } from "@/features/auth/use-auth";
import { CrmField, fieldProps } from "@/features/customers/crm/crm-field";
import { PAYMENT_REMINDER_SETTINGS_KEY, settingsApi } from "../api/settings-api";
import {
  buildReminderRequest,
  DAYS_AFTER_OPTIONS,
  DAYS_BEFORE_OPTIONS,
  daysAfterLabel,
  daysBeforeLabel,
  fromDays,
  type ReminderFormValues,
} from "./reminder-options";

export const REMINDER_CONFLICT_MESSAGE =
  "These settings were changed by someone else while you were editing. Your change was not saved. Reload the latest settings and try again.";
export const REMINDER_SAVED_MESSAGE = "Payment reminder settings saved.";
const REMINDER_INTRO =
  "Reminders are tasks assigned to the booking owner, or to the organisation owner when the booking owner is inactive or cannot view follow-ups. Each reminder closes automatically when its instalment is paid. Reminders never show amounts.";

/**
 * The "Reminder timing" card. The settings are read with settings.view (the page guard). Without settings.edit
 * the values are shown read-only. Saves send the version read last (expectedVersion); a 409 asks for a reload.
 */
export function PaymentRemindersCard() {
  const user = useAuthenticatedUser();
  const canEdit = hasPermission(user, permissionKey("settings", "edit"));
  const queryClient = useQueryClient();
  const [notice, setNotice] = useState<string | undefined>();
  const [conflict, setConflict] = useState(false);

  const query = useQuery({
    queryKey: PAYMENT_REMINDER_SETTINGS_KEY,
    queryFn: ({ signal }) => settingsApi.getPaymentReminders(signal),
  });

  const save = useMutation({
    mutationFn: (body: UpdatePaymentReminderSettingsRequest) =>
      settingsApi.updatePaymentReminders(body),
    onSuccess: (saved) => {
      queryClient.setQueryData(PAYMENT_REMINDER_SETTINGS_KEY, saved);
      setConflict(false);
      setNotice(REMINDER_SAVED_MESSAGE);
    },
    onError: (error) => {
      setNotice(undefined);
      if (isVersionConflict(error)) {
        setConflict(true);
        return;
      }
      setNotice(mutationErrorMessage(error));
    },
  });

  if (query.isPending) return <LoadingState label="Loading payment reminder settings" />;
  if (!query.data) {
    return <ApiErrorView error={query.error} onRetry={() => void query.refetch()} />;
  }

  const reload = () => {
    setConflict(false);
    setNotice(undefined);
    void query.refetch();
  };

  return (
    <section
      aria-labelledby="reminder-timing-heading"
      className="space-y-4 rounded-md border border-border bg-surface p-4"
    >
      <div className="space-y-2">
        <h2 id="reminder-timing-heading" className="text-lg font-semibold text-foreground">
          Reminder timing
        </h2>
        <p className="text-sm text-muted-foreground">{REMINDER_INTRO}</p>
      </div>

      {conflict ? (
        <div role="alert" className="space-y-2 text-sm text-danger">
          <p>{REMINDER_CONFLICT_MESSAGE}</p>
          <Button type="button" variant="outline" size="sm" onClick={reload}>
            Reload settings
          </Button>
        </div>
      ) : null}
      {notice ? (
        <p role="status" className="text-sm text-success">
          {notice}
        </p>
      ) : null}

      {canEdit ? (
        <ReminderForm
          // A reloaded or saved version remounts the form with the server's values.
          key={query.data.version}
          settings={query.data}
          saving={save.isPending}
          onSave={(body) => {
            setNotice(undefined);
            save.mutate(body);
          }}
        />
      ) : (
        <ReminderSummary settings={query.data} />
      )}
    </section>
  );
}

function ReminderSummary({ settings }: { settings: PaymentReminderSettings }) {
  return (
    <div className="space-y-3 text-sm">
      <dl className="grid gap-3 sm:grid-cols-2">
        <div>
          <dt className="font-medium text-foreground">Before the due date</dt>
          <dd className="text-muted-foreground">{daysBeforeLabel(settings.daysBefore)}</dd>
        </div>
        <div>
          <dt className="font-medium text-foreground">After the due date, while unpaid</dt>
          <dd className="text-muted-foreground">{daysAfterLabel(settings.daysAfter)}</dd>
        </div>
      </dl>
      <p className="text-muted-foreground">
        You can view these settings. Only users who can edit settings can change them.
      </p>
    </div>
  );
}

function ReminderForm({
  settings,
  saving,
  onSave,
}: {
  settings: PaymentReminderSettings;
  saving: boolean;
  onSave: (body: UpdatePaymentReminderSettingsRequest) => void;
}) {
  const { register, handleSubmit, formState } = useForm<ReminderFormValues>({
    defaultValues: {
      daysBefore: fromDays(settings.daysBefore),
      daysAfter: fromDays(settings.daysAfter),
    },
  });
  const [issue, setIssue] = useState<string | undefined>();
  const errors = formState.errors;
  const beforeId = "reminder-days-before";
  const afterId = "reminder-days-after";

  const submit = handleSubmit((values) => {
    const built = buildReminderRequest(values, settings.version);
    if ("issue" in built) {
      setIssue(built.issue);
      return;
    }
    setIssue(undefined);
    onSave(built.body);
  });

  return (
    <form onSubmit={(event) => void submit(event)} noValidate className="space-y-4">
      <CrmField id={beforeId} label="Remind before the due date" error={errors.daysBefore?.message}>
        <Select {...fieldProps(beforeId, errors.daysBefore?.message)} {...register("daysBefore")}>
          {DAYS_BEFORE_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </Select>
      </CrmField>
      <CrmField
        id={afterId}
        label="Remind after the due date, while unpaid"
        error={errors.daysAfter?.message}
      >
        <Select {...fieldProps(afterId, errors.daysAfter?.message)} {...register("daysAfter")}>
          {DAYS_AFTER_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </Select>
      </CrmField>
      {issue ? (
        <p role="alert" className="text-sm text-danger">
          {issue}
        </p>
      ) : null}
      <div className="flex justify-end">
        <Button type="submit" disabled={saving}>
          {saving ? "Saving..." : "Save reminder settings"}
        </Button>
      </div>
    </form>
  );
}
