import { zodResolver } from "@hookform/resolvers/zod";
import { inviteEmployeeRequestSchema } from "@ghar/contracts";
import { useState } from "react";
import { useForm, type FieldErrors, type Resolver } from "react-hook-form";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { ApiError } from "@/lib/api/errors";
import { adminApi } from "../api/admin-api";
import { fieldErrorsOf, mutationErrorMessage } from "../api-messages";
import { useDepartments } from "../departments";
import { OneTimeLink } from "../one-time-link";

/** Form values: the optional fields are absent or strings; the contract decides what is valid. */
interface InviteValues {
  name: string;
  email: string;
  primaryDepartmentId: string;
  phoneE164?: string | undefined;
  designation?: string | undefined;
}

type InviteFieldName = keyof InviteValues;

const validateInvite = zodResolver(inviteEmployeeRequestSchema);

const INVITE_FIELDS: readonly InviteFieldName[] = [
  "name",
  "email",
  "primaryDepartmentId",
  "phoneE164",
  "designation",
];

function isInviteField(path: string): path is InviteFieldName {
  return (INVITE_FIELDS as readonly string[]).includes(path);
}

/**
 * Required fields get plain copy here; everything else (email, phone format, length limits) is
 * validated by the contract schema. Empty optional fields are sent as absent, never as "".
 */
const inviteResolver: Resolver<InviteValues> = (values, context, options) => {
  const missing: FieldErrors<InviteValues> = {};
  if (!values.name.trim())
    missing.name = { type: "required", message: "Enter the employee's name." };
  if (!values.email.trim())
    missing.email = { type: "required", message: "Enter an email address." };
  if (!values.primaryDepartmentId) {
    missing.primaryDepartmentId = { type: "required", message: "Choose a primary department." };
  }
  if (Object.keys(missing).length > 0) {
    return Promise.resolve({ values: {}, errors: missing });
  }
  return validateInvite(
    {
      name: values.name,
      email: values.email.trim(),
      primaryDepartmentId: values.primaryDepartmentId,
      phoneE164: values.phoneE164?.trim() || undefined,
      designation: values.designation?.trim() || undefined,
    },
    context,
    options,
  );
};

interface InvitedResult {
  name: string;
  activationUrl: string;
  activationExpiresAt: string;
}

/**
 * Invite dialog. Mounted only while open, so the one-time activation link held in state is
 * discarded when the dialog closes. Nothing is written to browser storage or the query cache.
 */
export function InviteEmployeeForm({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient();
  const departments = useDepartments();
  const [result, setResult] = useState<InvitedResult | undefined>();
  const [submitError, setSubmitError] = useState<string | undefined>();
  const form = useForm<InviteValues>({
    resolver: inviteResolver,
    defaultValues: { name: "", email: "", primaryDepartmentId: "", phoneE164: "", designation: "" },
  });
  const { errors, isSubmitting } = form.formState;

  const onSubmit = form.handleSubmit(async (values) => {
    setSubmitError(undefined);
    const body = {
      name: values.name,
      email: values.email,
      primaryDepartmentId: values.primaryDepartmentId,
      ...(values.phoneE164 ? { phoneE164: values.phoneE164 } : {}),
      ...(values.designation ? { designation: values.designation } : {}),
    };
    try {
      const response = await adminApi.invite(body);
      setResult({
        name: values.name,
        activationUrl: response.activationUrl,
        activationExpiresAt: response.activationExpiresAt,
      });
      void queryClient.invalidateQueries({ queryKey: ["admin", "employees"] });
    } catch (error) {
      for (const fieldError of fieldErrorsOf(error)) {
        if (isInviteField(fieldError.path)) {
          form.setError(fieldError.path, { type: fieldError.code, message: fieldError.message });
        }
      }
      setSubmitError(
        error instanceof ApiError && error.status === 400
          ? "Check the highlighted fields."
          : mutationErrorMessage(error),
      );
    }
  });

  return (
    <Dialog open onClose={onClose} title="Invite employee" size="lg">
      {result ? (
        <div className="space-y-4">
          <p role="status" className="text-sm text-foreground">
            {result.name} has been invited. They have no access until you grant it on the Access
            tab.
          </p>
          <OneTimeLink url={result.activationUrl} expiresAt={result.activationExpiresAt} />
          <div className="flex justify-end">
            <Button onClick={onClose}>Done</Button>
          </div>
        </div>
      ) : (
        <form onSubmit={(event) => void onSubmit(event)} noValidate className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="invite-name">Full name</Label>
              <Input
                id="invite-name"
                autoComplete="off"
                aria-invalid={errors.name ? true : undefined}
                aria-describedby={errors.name ? "invite-name-error" : undefined}
                {...form.register("name")}
              />
              <FieldError id="invite-name-error" message={errors.name?.message} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="invite-email">Email</Label>
              <Input
                id="invite-email"
                type="email"
                autoComplete="off"
                inputMode="email"
                aria-invalid={errors.email ? true : undefined}
                aria-describedby={errors.email ? "invite-email-error" : undefined}
                {...form.register("email")}
              />
              <FieldError id="invite-email-error" message={errors.email?.message} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="invite-department">Primary department</Label>
              <Select
                id="invite-department"
                aria-invalid={errors.primaryDepartmentId ? true : undefined}
                aria-describedby={
                  errors.primaryDepartmentId ? "invite-department-error" : undefined
                }
                {...form.register("primaryDepartmentId")}
              >
                <option value="">Choose a department</option>
                {(departments.data ?? []).map((department) => (
                  <option key={department.id} value={department.id}>
                    {department.name}
                  </option>
                ))}
              </Select>
              <FieldError
                id="invite-department-error"
                message={errors.primaryDepartmentId?.message}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="invite-designation">Designation (optional)</Label>
              <Input id="invite-designation" autoComplete="off" {...form.register("designation")} />
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="invite-phone">Phone (optional)</Label>
              <Input
                id="invite-phone"
                type="tel"
                autoComplete="off"
                placeholder="+919876543210"
                aria-invalid={errors.phoneE164 ? true : undefined}
                aria-describedby={errors.phoneE164 ? "invite-phone-error" : undefined}
                {...form.register("phoneE164")}
              />
              <FieldError id="invite-phone-error" message={errors.phoneE164?.message} />
            </div>
          </div>
          {submitError ? (
            <p role="alert" className="text-sm text-danger">
              {submitError}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={isSubmitting}>
              {isSubmitting ? "Inviting..." : "Send invitation"}
            </Button>
          </div>
        </form>
      )}
    </Dialog>
  );
}
