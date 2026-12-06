import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type Department, updateDepartmentRequestSchema } from "@ghar/contracts";
import { useId, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { isForbiddenError } from "../access/access-action-errors";
import { adminApi } from "../api/admin-api";
import { FORBIDDEN_CHANGE_MESSAGE, mutationErrorMessage } from "../api-messages";

/** Rename or recode. Only the fields that changed are sent, with the reason. */
export function EditDepartmentDialog({
  department,
  onClose,
  onSaved,
}: {
  department: Department;
  onClose: () => void;
  onSaved: () => void;
}) {
  return (
    <Dialog
      open
      onClose={onClose}
      title="Rename or change code"
      description={`Changes apply to ${department.name} everywhere it is shown.`}
    >
      <EditDepartmentForm department={department} onClose={onClose} onSaved={onSaved} />
    </Dialog>
  );
}

function EditDepartmentForm({
  department,
  onClose,
  onSaved,
}: {
  department: Department;
  onClose: () => void;
  onSaved: () => void;
}) {
  const queryClient = useQueryClient();
  const nameId = useId();
  const codeId = useId();
  const reasonId = useId();
  const errorId = `${reasonId}-error`;
  const [name, setName] = useState(department.name);
  const [code, setCode] = useState(department.code);
  const [reason, setReason] = useState("");
  const [fieldError, setFieldError] = useState<string | undefined>();
  const [submitError, setSubmitError] = useState<string | undefined>();
  const mutation = useMutation({
    mutationFn: (body: Parameters<typeof adminApi.updateDepartment>[1]) =>
      adminApi.updateDepartment(department.id, body),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["admin", "departments"] }),
  });

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitError(undefined);
    const changes: { name?: string; code?: string } = {};
    if (name.trim() !== department.name) changes.name = name;
    if (code !== department.code) changes.code = code;
    if (Object.keys(changes).length === 0) {
      setSubmitError("Nothing to update");
      return;
    }
    const parsed = updateDepartmentRequestSchema.safeParse({ ...changes, reason });
    if (!parsed.success) {
      setFieldError(parsed.error.issues[0]?.message ?? "Check the fields.");
      return;
    }
    setFieldError(undefined);
    try {
      await mutation.mutateAsync(parsed.data);
      onSaved();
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
          aria-describedby={`${codeId}-hint`}
          onChange={(event) => setCode(event.target.value.toUpperCase())}
        />
        <p id={`${codeId}-hint`} className="text-xs text-muted-foreground">
          Uppercase letters, digits or underscore. Start with a letter; 2 to 32 characters.
        </p>
      </div>
      <div className="space-y-2">
        <Label htmlFor={reasonId}>Reason</Label>
        <Textarea
          id={reasonId}
          value={reason}
          maxLength={500}
          aria-invalid={fieldError ? true : undefined}
          aria-describedby={fieldError ? errorId : undefined}
          onChange={(event) => setReason(event.target.value)}
        />
        <FieldError id={errorId} message={fieldError} />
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
        <Button type="submit" disabled={mutation.isPending}>
          {mutation.isPending ? "Saving..." : "Save department"}
        </Button>
      </div>
    </form>
  );
}
