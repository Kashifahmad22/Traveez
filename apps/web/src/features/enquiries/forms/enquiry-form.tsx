import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  hasPermission,
  permissionKey,
  type CreateEnquiryRequest,
  type EnquiryDetail,
  type OwnerCandidate,
  type UpdateEnquiryRequest,
} from "@ghar/contracts";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { useAuthenticatedUser } from "@/features/auth/use-auth";
import { ApiError } from "@/lib/api/errors";
import { enquiriesApi } from "../api/enquiries-api";
import { enquiryMutationMessage } from "../enquiry-messages";
import { enquiryKeys } from "../query-keys";
import { CustomerPicker, type CustomerRef } from "./customer-picker";
import {
  buildCreatePayload,
  buildUpdatePayload,
  emptyEnquiryFormValues,
  formValuesFromEnquiry,
  type EnquiryFormValues,
  type Issue,
} from "./enquiry-form-values";
import type { FormErrors } from "./enquiry-form-fields";
import {
  BudgetSourceFields,
  DestinationsField,
  Field,
  OwnerField,
  Section,
  TravellerFields,
  TripFields,
  controlProps,
} from "./enquiry-form-fields";
import { Textarea } from "@/components/ui/textarea";

/** Form fields the contract paths map onto. Any other server path is shown at form level. */
const FORM_FIELDS = new Set([
  "customerId",
  "destinations",
  "tripType",
  "startingCity",
  "travelStart",
  "travelEnd",
  "flexibleDates",
  "nights",
  "adults",
  "infants",
  "requirements",
  "budgetPaise",
  "source",
  "priority",
  "remarks",
  "ownerEmployeeId",
]);

type Job =
  | { kind: "create"; body: CreateEnquiryRequest }
  | { kind: "update"; enquiryId: string; body: UpdateEnquiryRequest };

interface EnquiryFormProps {
  /** Present in edit mode: the server's current view (its version guards the save). */
  enquiry?: EnquiryDetail;
  /** Create from a customer page: the customer is fixed and shown read-only. */
  prefillCustomer?: CustomerRef;
  onSaved: (enquiry: EnquiryDetail) => void;
  onCancel: () => void;
}

/** Errors keyed by field. Child-age rows keep their index (`childAges.0`), as the contract reports them. */
function toFieldErrors(issues: readonly Issue[]): FormErrors {
  const map: FormErrors = {};
  for (const issue of issues) map[issue.path] ??= issue.message;
  return map;
}

/**
 * Create and edit an enquiry (CRM-4). Validation runs through the contract schemas (buildCreatePayload /
 * buildUpdatePayload); the server's field errors land on the same fields. The owner picker appears on
 * create only with enquiries.assign, and the server re-checks every choice.
 */
export function EnquiryForm({ enquiry, prefillCustomer, onSaved, onCancel }: EnquiryFormProps) {
  const user = useAuthenticatedUser();
  const queryClient = useQueryClient();
  const editing = enquiry !== undefined;
  const canAssign = hasPermission(user, permissionKey("enquiries", "assign"));
  const form = useForm<EnquiryFormValues>({
    defaultValues: enquiry
      ? formValuesFromEnquiry(enquiry)
      : emptyEnquiryFormValues(prefillCustomer?.id ?? ""),
  });
  const [customer, setCustomer] = useState<CustomerRef | undefined>(prefillCustomer);
  const [owner, setOwner] = useState<OwnerCandidate | undefined>();
  const [errors, setErrors] = useState<FormErrors>({});
  const [formError, setFormError] = useState<string | undefined>();

  const save = useMutation({
    mutationFn: (job: Job) =>
      job.kind === "create"
        ? enquiriesApi.create(job.body)
        : enquiriesApi.update(job.enquiryId, job.body),
  });

  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(undefined);
    setErrors({});
    if (!editing && !customer) {
      setErrors({ customerId: "Choose the customer for this enquiry." });
      return;
    }
    const built = editing
      ? buildUpdatePayload(values, { expectedVersion: enquiry.version })
      : buildCreatePayload(
          { ...values, customerId: customer?.id ?? "" },
          { ownerEmployeeId: canAssign ? owner?.employeeId : undefined },
        );
    if (!built.ok) {
      const map = toFieldErrors(built.issues);
      setErrors(map);
      const unplaced = built.issues.find((issue) => !isFormField(issue.path));
      setFormError(
        unplaced?.message ??
          (built.issues.length > 0 ? "Check the highlighted fields." : undefined),
      );
      return;
    }
    const job: Job = editing
      ? { kind: "update", enquiryId: enquiry.id, body: built.body as UpdateEnquiryRequest }
      : { kind: "create", body: built.body as CreateEnquiryRequest };
    try {
      const saved = await save.mutateAsync(job);
      queryClient.setQueryData(enquiryKeys.detail(saved.id), saved);
      void queryClient.invalidateQueries({ queryKey: enquiryKeys.all });
      onSaved(saved);
    } catch (error) {
      handleSaveError(error);
    }
  });

  function handleSaveError(error: unknown) {
    if (error instanceof ApiError && error.status === 400 && error.fieldErrors.length > 0) {
      // Schema failures: fields we render get their message; anything else is shown at form level.
      const placed = error.fieldErrors.filter((issue) => isFormField(issue.path));
      setErrors(toFieldErrors(placed));
      const unplaced = error.fieldErrors.find((issue) => !isFormField(issue.path));
      setFormError(
        unplaced?.message ?? (placed.length > 0 ? undefined : enquiryMutationMessage(error)),
      );
      return;
    }
    // A stale or archived record: reload the detail so the page matches the server.
    if (editing && error instanceof ApiError && (error.status === 409 || error.status === 422)) {
      void queryClient.invalidateQueries({ queryKey: enquiryKeys.detail(enquiry.id) });
    }
    setFormError(enquiryMutationMessage(error));
  }

  const submitLabel = save.isPending ? "Saving..." : editing ? "Save changes" : "Create enquiry";

  return (
    <form
      onSubmit={(event) => void onSubmit(event)}
      noValidate
      aria-label={editing ? "Edit enquiry" : "New enquiry"}
      className="space-y-6"
    >
      <Section title="Customer">
        {editing || prefillCustomer ? (
          <CustomerReadOnly
            name={editing ? enquiry.customer.displayName : (prefillCustomer?.displayName ?? "")}
          />
        ) : (
          <CustomerPicker value={customer} onChange={setCustomer} error={errors.customerId} />
        )}
      </Section>

      <Section title="Trip">
        <DestinationsField form={form} error={errors.destinations} />
        <TripFields form={form} errors={errors} />
      </Section>

      <Section title="Travellers">
        <TravellerFields form={form} errors={errors} />
      </Section>

      <Section title="Requirements">
        <Field
          id="enquiry-requirements"
          label="What the customer needs"
          error={errors.requirements}
        >
          <Textarea
            id="enquiry-requirements"
            rows={4}
            maxLength={2000}
            {...controlProps("enquiry-requirements", errors.requirements)}
            {...form.register("requirements")}
          />
        </Field>
      </Section>

      <Section title="Budget, source and priority">
        <BudgetSourceFields form={form} errors={errors} />
      </Section>

      <Section title="Internal remarks">
        <Field
          id="enquiry-remarks"
          label="Remarks"
          error={errors.remarks}
          hint="For the team only. Not shown to the customer."
        >
          <Textarea
            id="enquiry-remarks"
            rows={3}
            maxLength={2000}
            {...controlProps("enquiry-remarks", errors.remarks, true)}
            {...form.register("remarks")}
          />
        </Field>
      </Section>

      {!editing && canAssign ? (
        <Section title="Owner">
          <OwnerField value={owner} onChange={setOwner} error={errors.ownerEmployeeId} />
        </Section>
      ) : null}

      {formError ? (
        <p role="alert" className="text-sm text-danger">
          {formError}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-3">
        <Button type="submit" disabled={save.isPending}>
          {submitLabel}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function isFormField(path: string): boolean {
  return FORM_FIELDS.has(path) || /^childAges\.\d+$/.test(path);
}

/** The customer of an enquiry being edited, or the one a customer page opened it for. */
function CustomerReadOnly({ name }: { name: string }) {
  return (
    <div className="rounded-md border border-border bg-muted/40 p-3">
      <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
        Customer
      </span>
      <span className="block font-medium text-foreground">{name}</span>
    </div>
  );
}
