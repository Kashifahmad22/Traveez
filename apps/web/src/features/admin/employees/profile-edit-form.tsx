import { useQueryClient } from "@tanstack/react-query";
import { updateEmployeeProfileRequestSchema, type EmployeeDetail } from "@ghar/contracts";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { adminApi } from "../api/admin-api";
import { mutationErrorMessage } from "../api-messages";
import { adminKeys } from "../query-keys";

interface ProfileValues {
  name: string;
  designation: string;
  employeeCode: string;
  phone: string;
  joinDate: string;
  reason: string;
}

type ChangeableKey = "name" | "designation" | "employeeCode" | "phoneE164" | "joinDate";

function emptyToNull(value: string): string | null {
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

/**
 * Profile edit. Only changed fields are sent, plus the required reason. The body is checked against
 * the contract before sending, so the API's own rules (phone format, date) show up next to the field.
 */
export function ProfileEditForm({
  employee,
  onCancel,
  onSaved,
}: {
  employee: EmployeeDetail;
  onCancel: () => void;
  onSaved: (message: string) => void;
}) {
  const queryClient = useQueryClient();
  const [notice, setNotice] = useState<string | undefined>();
  const form = useForm<ProfileValues>({
    defaultValues: {
      name: employee.name,
      designation: employee.designation ?? "",
      employeeCode: employee.employeeCode ?? "",
      phone: employee.phoneE164 ?? "",
      joinDate: employee.joinDate ?? "",
      reason: "",
    },
  });
  const { errors, isSubmitting } = form.formState;

  const onSubmit = form.handleSubmit(async (values) => {
    setNotice(undefined);
    form.clearErrors();
    const next: Record<ChangeableKey, string | null> = {
      name: values.name.trim(),
      designation: emptyToNull(values.designation),
      employeeCode: emptyToNull(values.employeeCode),
      phoneE164: emptyToNull(values.phone),
      joinDate: emptyToNull(values.joinDate),
    };
    const current: Record<ChangeableKey, string | null> = {
      name: employee.name,
      designation: employee.designation,
      employeeCode: employee.employeeCode,
      phoneE164: employee.phoneE164,
      joinDate: employee.joinDate,
    };
    const changed = (Object.keys(next) as ChangeableKey[]).filter(
      (key) => next[key] !== current[key],
    );
    if (changed.length === 0) {
      setNotice("Nothing to update");
      return;
    }
    const body: Record<string, unknown> = {};
    for (const key of changed) body[key] = next[key];
    body.reason = values.reason.trim();

    const parsed = updateEmployeeProfileRequestSchema.safeParse(body);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const field = issue.path[0];
        if (
          field === "reason" ||
          field === "name" ||
          field === "phoneE164" ||
          field === "joinDate"
        ) {
          form.setError(field === "phoneE164" ? "phone" : field, {
            type: issue.code,
            message: issue.message,
          });
        } else {
          form.setError("root", { type: issue.code, message: issue.message });
        }
      }
      return;
    }

    try {
      const updated = await adminApi.updateProfile(employee.id, parsed.data);
      queryClient.setQueryData(adminKeys.employee(employee.id), updated);
      void queryClient.invalidateQueries({ queryKey: ["admin", "employees"] });
      void queryClient.invalidateQueries({ queryKey: adminKeys.accessReviews });
      onSaved("Profile updated.");
    } catch (error) {
      form.setError("root", { type: "server", message: mutationErrorMessage(error) });
    }
  });

  return (
    <form
      onSubmit={(event) => void onSubmit(event)}
      noValidate
      className="grid gap-4 sm:grid-cols-2"
    >
      <div className="space-y-2">
        <Label htmlFor="profile-name">Full name</Label>
        <Input
          id="profile-name"
          aria-invalid={errors.name ? true : undefined}
          aria-describedby={errors.name ? "profile-name-error" : undefined}
          {...form.register("name")}
        />
        <FieldError id="profile-name-error" message={errors.name?.message} />
      </div>
      <div className="space-y-2">
        <Label htmlFor="profile-designation">Designation</Label>
        <Input id="profile-designation" {...form.register("designation")} />
      </div>
      <div className="space-y-2">
        <Label htmlFor="profile-code">Employee code</Label>
        <Input id="profile-code" {...form.register("employeeCode")} />
      </div>
      <div className="space-y-2">
        <Label htmlFor="profile-phone">Phone</Label>
        <Input
          id="profile-phone"
          type="tel"
          placeholder="+919876543210"
          aria-invalid={errors.phone ? true : undefined}
          aria-describedby={errors.phone ? "profile-phone-error" : undefined}
          {...form.register("phone")}
        />
        <FieldError id="profile-phone-error" message={errors.phone?.message} />
      </div>
      <div className="space-y-2">
        <Label htmlFor="profile-join">Join date</Label>
        <Input
          id="profile-join"
          type="date"
          aria-invalid={errors.joinDate ? true : undefined}
          aria-describedby={errors.joinDate ? "profile-join-error" : undefined}
          {...form.register("joinDate")}
        />
        <FieldError id="profile-join-error" message={errors.joinDate?.message} />
      </div>
      <div className="space-y-2 sm:col-span-2">
        <Label htmlFor="profile-reason">Reason for this change</Label>
        <Textarea
          id="profile-reason"
          maxLength={500}
          aria-invalid={errors.reason ? true : undefined}
          aria-describedby={errors.reason ? "profile-reason-error" : undefined}
          {...form.register("reason")}
        />
        <FieldError id="profile-reason-error" message={errors.reason?.message} />
      </div>
      {notice ? (
        <p role="status" className="text-sm text-muted-foreground sm:col-span-2">
          {notice}
        </p>
      ) : null}
      {errors.root ? (
        <p role="alert" className="text-sm text-danger sm:col-span-2">
          {errors.root.message}
        </p>
      ) : null}
      <div className="flex justify-end gap-2 sm:col-span-2">
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={isSubmitting}>
          {isSubmitting ? "Saving..." : "Save profile"}
        </Button>
      </div>
    </form>
  );
}
