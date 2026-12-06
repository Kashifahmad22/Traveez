import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createDepartmentRequestSchema } from "@ghar/contracts";
import { useId, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { adminApi } from "../api/admin-api";
import { FORBIDDEN_CHANGE_MESSAGE, mutationErrorMessage } from "../api-messages";
import { isForbiddenError } from "../access/access-action-errors";

export function CreateDepartmentDialog({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (name: string) => void;
}) {
  return (
    <Dialog
      open
      onClose={onClose}
      title="New department"
      description="Departments group employees for their primary and additional memberships."
    >
      <CreateDepartmentForm onClose={onClose} onCreated={onCreated} />
    </Dialog>
  );
}

function CreateDepartmentForm({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (name: string) => void;
}) {
  const queryClient = useQueryClient();
  const nameId = useId();
  const codeId = useId();
  const codeHintId = `${codeId}-hint`;
  const errorId = `${codeId}-error`;
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [fieldError, setFieldError] = useState<string | undefined>();
  const [submitError, setSubmitError] = useState<string | undefined>();
  const mutation = useMutation({ mutationFn: adminApi.createDepartment });

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitError(undefined);
    const parsed = createDepartmentRequestSchema.safeParse({ name, code });
    if (!parsed.success) {
      setFieldError(parsed.error.issues[0]?.message ?? "Check the department name and code.");
      return;
    }
    setFieldError(undefined);
    try {
      const created = await mutation.mutateAsync(parsed.data);
      void queryClient.invalidateQueries({ queryKey: ["admin", "departments"] });
      onCreated(created.name);
    } catch (failure) {
      setSubmitError(
        isForbiddenError(failure) ? FORBIDDEN_CHANGE_MESSAGE : mutationErrorMessage(failure),
      );
    }
  }

  return (
    <form onSubmit={(event) => void onSubmit(event)} noValidate className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor={nameId}>Name</Label>
        <Input
          id={nameId}
          value={name}
          maxLength={100}
          onChange={(event) => setName(event.target.value)}
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor={codeId}>Code</Label>
        <Input
          id={codeId}
          value={code}
          maxLength={32}
          autoComplete="off"
          className="font-mono"
          aria-describedby={fieldError ? `${codeHintId} ${errorId}` : codeHintId}
          aria-invalid={fieldError ? true : undefined}
          onChange={(event) => setCode(event.target.value.toUpperCase())}
        />
        <p id={codeHintId} className="text-xs text-muted-foreground">
          Uppercase letters, digits or underscore. Start with a letter; 2 to 32 characters.
        </p>
      </div>
      <FieldError id={errorId} message={fieldError} />
      {submitError ? (
        <p role="alert" className="text-sm text-danger">
          {submitError}
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={mutation.isPending}>
          {mutation.isPending ? "Creating..." : "Create department"}
        </Button>
      </div>
    </form>
  );
}
