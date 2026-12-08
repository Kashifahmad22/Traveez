import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  archiveEnquiryRequestSchema,
  canTransitionEnquiry,
  changeEnquiryStatusRequestSchema,
  ENQUIRY_LOST_REASONS,
  ENQUIRY_PRIORITIES,
  ENQUIRY_STATUSES,
  type EnquiryDetail,
  type EnquiryStatus,
} from "@ghar/contracts";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { ReasonDialog } from "@/features/admin/reason-dialog";
import { enquiriesApi } from "../api/enquiries-api";
import { enquiryMutationMessage } from "../enquiry-messages";
import { LOST_REASON_LABELS, PRIORITY_LABELS, STATUS_LABELS } from "../labels";
import { refreshAfterFailure, storeEnquiry } from "./enquiry-store";

/** Status change. Only the server's transition targets are offered; LOST needs a reason code. */
export function StatusControl({ enquiry }: { enquiry: EnquiryDetail }) {
  const queryClient = useQueryClient();
  const targetId = useId();
  const reasonId = useId();
  const [to, setTo] = useState("");
  const [lostReason, setLostReason] = useState("");
  const [errors, setErrors] = useState<{ to?: string; lostReason?: string }>({});
  const [formError, setFormError] = useState<string | undefined>();
  const [notice, setNotice] = useState<string | undefined>();

  const targets = ENQUIRY_STATUSES.filter((status) => canTransitionEnquiry(enquiry.status, status));
  const offered = enquiry.allowedActions.includes("change_status") && targets.length > 0;

  const change = useMutation({
    mutationFn: (body: { to: EnquiryStatus; lostReason?: (typeof ENQUIRY_LOST_REASONS)[number] }) =>
      enquiriesApi.changeStatus(enquiry.id, { expectedVersion: enquiry.version, ...body }),
    onSuccess: (updated) => {
      storeEnquiry(queryClient, updated);
      setTo("");
      setLostReason("");
      setErrors({});
      setNotice(`Status changed to ${STATUS_LABELS[updated.status]}.`);
    },
    onError: (error) => {
      refreshAfterFailure(queryClient, enquiry.id, error);
      setFormError(enquiryMutationMessage(error));
    },
  });

  if (!offered) return null;

  function submit() {
    setFormError(undefined);
    setNotice(undefined);
    if (to === "") {
      setErrors({ to: "Choose the new status." });
      return;
    }
    const parsed = changeEnquiryStatusRequestSchema.safeParse({
      expectedVersion: enquiry.version,
      to,
      ...(to === "LOST" && lostReason !== "" ? { lostReason } : {}),
    });
    if (!parsed.success) {
      const next: { to?: string; lostReason?: string } = {};
      for (const issue of parsed.error.issues) {
        if (issue.path[0] === "lostReason") next.lostReason = issue.message;
      }
      setErrors(next);
      return;
    }
    setErrors({});
    change.mutate(
      parsed.data.lostReason !== undefined
        ? { to: parsed.data.to, lostReason: parsed.data.lostReason }
        : { to: parsed.data.to },
    );
  }

  return (
    <form
      aria-label="Change status"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
      className="space-y-3 rounded-md border border-border bg-surface p-4"
    >
      <p className="text-sm text-foreground">
        Current status: <span className="font-medium">{STATUS_LABELS[enquiry.status]}</span>
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor={targetId}>New status</Label>
          <Select
            id={targetId}
            value={to}
            aria-invalid={errors.to ? true : undefined}
            onChange={(event) => {
              setTo(event.target.value);
              setErrors({});
            }}
          >
            <option value="">Choose a status</option>
            {targets.map((status) => (
              <option key={status} value={status}>
                {STATUS_LABELS[status]}
              </option>
            ))}
          </Select>
          <FieldError id={`${targetId}-error`} message={errors.to} />
        </div>
        {to === "LOST" ? (
          <div className="space-y-1.5">
            <Label htmlFor={reasonId}>Why was it lost?</Label>
            <Select
              id={reasonId}
              value={lostReason}
              aria-invalid={errors.lostReason ? true : undefined}
              aria-describedby={errors.lostReason ? `${reasonId}-error` : undefined}
              onChange={(event) => {
                setLostReason(event.target.value);
                setErrors({});
              }}
            >
              <option value="">Choose a reason</option>
              {ENQUIRY_LOST_REASONS.map((reason) => (
                <option key={reason} value={reason}>
                  {LOST_REASON_LABELS[reason]}
                </option>
              ))}
            </Select>
            <FieldError id={`${reasonId}-error`} message={errors.lostReason} />
          </div>
        ) : null}
      </div>
      {formError ? (
        <p role="alert" className="text-sm text-danger">
          {formError}
        </p>
      ) : null}
      {notice ? (
        <p role="status" className="text-sm text-success">
          {notice}
        </p>
      ) : null}
      <Button type="submit" disabled={change.isPending}>
        {change.isPending ? "Saving..." : "Change status"}
      </Button>
    </form>
  );
}

/** Priority is a small edit of its own, offered with enquiries.edit (allowedActions "edit"). */
export function PriorityControl({ enquiry }: { enquiry: EnquiryDetail }) {
  const queryClient = useQueryClient();
  const selectId = useId();
  const [priority, setPriority] = useState(enquiry.priority);
  const [formError, setFormError] = useState<string | undefined>();
  const [notice, setNotice] = useState<string | undefined>();

  const save = useMutation({
    mutationFn: () =>
      enquiriesApi.update(enquiry.id, { expectedVersion: enquiry.version, priority }),
    onSuccess: (updated) => {
      storeEnquiry(queryClient, updated);
      setNotice(`Priority set to ${PRIORITY_LABELS[updated.priority]}.`);
    },
    onError: (error) => {
      refreshAfterFailure(queryClient, enquiry.id, error);
      setFormError(enquiryMutationMessage(error));
    },
  });

  if (!enquiry.allowedActions.includes("edit")) return null;
  return (
    <form
      aria-label="Priority"
      className="flex flex-wrap items-end gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        setFormError(undefined);
        setNotice(undefined);
        save.mutate();
      }}
    >
      <div className="space-y-1.5">
        <Label htmlFor={selectId}>Priority</Label>
        <Select
          id={selectId}
          value={priority}
          onChange={(event) => setPriority(event.target.value as typeof priority)}
        >
          {ENQUIRY_PRIORITIES.map((value) => (
            <option key={value} value={value}>
              {PRIORITY_LABELS[value]}
            </option>
          ))}
        </Select>
      </div>
      <Button
        type="submit"
        variant="outline"
        disabled={save.isPending || priority === enquiry.priority}
      >
        {save.isPending ? "Saving..." : "Update priority"}
      </Button>
      {formError ? (
        <p role="alert" className="w-full text-sm text-danger">
          {formError}
        </p>
      ) : null}
      {notice ? (
        <p role="status" className="w-full text-sm text-success">
          {notice}
        </p>
      ) : null}
    </form>
  );
}

/** Archive or restore with a reason (enquiries.delete). Buttons follow allowedActions. */
export function LifecycleControl({ enquiry }: { enquiry: EnquiryDetail }) {
  const queryClient = useQueryClient();
  const [dialog, setDialog] = useState<"archive" | "restore" | undefined>();
  const [notice, setNotice] = useState<string | undefined>();
  const lifecycle = useMutation({
    mutationFn: ({ action, reason }: { action: "archive" | "restore"; reason: string }) =>
      action === "archive"
        ? enquiriesApi.archive(enquiry.id, reason)
        : enquiriesApi.restore(enquiry.id, reason),
    onSuccess: (updated, variables) => {
      storeEnquiry(queryClient, updated);
      setDialog(undefined);
      setNotice(variables.action === "archive" ? "Enquiry archived." : "Enquiry restored.");
    },
    onError: (error) => refreshAfterFailure(queryClient, enquiry.id, error),
  });

  const canArchive = enquiry.allowedActions.includes("archive");
  const canRestore = enquiry.allowedActions.includes("restore");
  if (!canArchive && !canRestore)
    return notice ? (
      <p role="status" className="text-sm text-success">
        {notice}
      </p>
    ) : null;
  return (
    <div className="space-y-2">
      {canArchive ? (
        <Button variant="outline" onClick={() => setDialog("archive")}>
          Archive
        </Button>
      ) : null}
      {canRestore ? (
        <Button variant="outline" onClick={() => setDialog("restore")}>
          Restore
        </Button>
      ) : null}
      {notice ? (
        <p role="status" className="text-sm text-success">
          {notice}
        </p>
      ) : null}
      {dialog ? (
        <ReasonDialog
          open
          onClose={() => setDialog(undefined)}
          title={dialog === "archive" ? "Archive enquiry" : "Restore enquiry"}
          description={
            dialog === "archive"
              ? "The enquiry leaves the active lists unless you include archived ones. Its notes and history stay."
              : "The enquiry returns to the active lists."
          }
          confirmLabel={dialog === "archive" ? "Archive enquiry" : "Restore enquiry"}
          reasonSchema={archiveEnquiryRequestSchema.shape.reason}
          destructive={dialog === "archive"}
          errorMessage={enquiryMutationMessage}
          onConfirm={async (reason) => {
            setNotice(undefined);
            await lifecycle.mutateAsync({ action: dialog, reason });
          }}
        />
      ) : null}
    </div>
  );
}
