import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  upsertPermissionTemplateRequestSchema,
  type SensitivePermission,
  type Action,
  type Module,
  type Scope,
} from "@ghar/contracts";
import { useId, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { AccessGrid } from "../access/access-grid";
import { DiscountField } from "../access/discount-field";
import { percentTextToBps, snapshotFrom } from "../access/access-model";
import {
  applyDiscountText,
  applyScope,
  applySensitive,
  stateFromSnapshot,
  type EditorState,
} from "../access/editor-state";
import { SensitivePanel } from "../access/sensitive-panel";
import { adminApi } from "../api/admin-api";
import { FORBIDDEN_CHANGE_MESSAGE, mutationErrorMessage } from "../api-messages";
import { adminKeys } from "../query-keys";
import { useNavigate } from "react-router";
import { isForbiddenError } from "../access/access-action-errors";
import type { PermissionTemplate } from "../template-types";

const EMPTY_SNAPSHOT = { grants: [], sensitive: [], maxDiscountBps: 0 } as const;

/**
 * Owner-only template editor: name, description, the same grid as the Access tab, discount and a reason.
 * Saving creates a new template or updates one. Neither changes anyone's access until it is re-applied.
 */
export function TemplateEditor({ initial }: { initial?: PermissionTemplate }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const nameId = useId();
  const descriptionId = useId();
  const reasonId = useId();
  const [name, setName] = useState(initial?.name ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [access, setAccess] = useState<EditorState>(() =>
    stateFromSnapshot(initial ?? EMPTY_SNAPSHOT),
  );
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | undefined>();

  const saveMutation = useMutation({
    mutationFn: (body: Parameters<typeof adminApi.createTemplate>[0]) =>
      initial ? adminApi.updateTemplate(initial.id, body) : adminApi.createTemplate(body),
  });

  const discountValid = percentTextToBps(access.discountText) !== undefined;
  const saving = saveMutation.isPending;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(undefined);
    if (!discountValid) {
      setError("Enter the maximum discount as 0 to 100 with up to two decimals.");
      return;
    }
    const parsed = upsertPermissionTemplateRequestSchema.safeParse({
      name,
      description,
      ...snapshotFrom(access.draft),
      reason,
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Check the highlighted fields.");
      return;
    }
    try {
      const saved = await saveMutation.mutateAsync(parsed.data);
      queryClient.setQueryData(adminKeys.template(saved.id), saved);
      void queryClient.invalidateQueries({ queryKey: adminKeys.templates });
      navigate(`/team/templates/${saved.id}`);
    } catch (failure) {
      setError(
        isForbiddenError(failure) ? FORBIDDEN_CHANGE_MESSAGE : mutationErrorMessage(failure),
      );
    }
  }

  return (
    <form onSubmit={(event) => void onSubmit(event)} noValidate className="space-y-6">
      <p className="text-sm text-foreground">
        Editing a template does not change anyone&apos;s access until you re-apply it.
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor={nameId}>Template name</Label>
          <Input
            id={nameId}
            value={name}
            maxLength={100}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor={descriptionId}>Description</Label>
          <Textarea
            id={descriptionId}
            value={description}
            maxLength={500}
            onChange={(event) => setDescription(event.target.value)}
          />
        </div>
      </div>

      <section aria-labelledby="template-grid-heading" className="space-y-3">
        <h2 id="template-grid-heading" className="text-lg font-semibold text-foreground">
          Module access
        </h2>
        <AccessGrid
          state={access}
          editable
          onScopeChange={(module: Module, action: Action, scope: Scope | null) =>
            setAccess((prev) => applyScope(prev, module, action, scope))
          }
        />
      </section>

      <DiscountField
        text={access.discountText}
        editable
        changed={false}
        onChange={(text) => setAccess((prev) => applyDiscountText(prev, text))}
      />

      <SensitivePanel
        state={access}
        editable
        onChange={(key: SensitivePermission, on: boolean) =>
          setAccess((prev) => applySensitive(prev, key, on))
        }
      />

      <div className="space-y-2">
        <Label htmlFor={reasonId}>Reason for this change</Label>
        <Textarea
          id={reasonId}
          value={reason}
          maxLength={500}
          onChange={(event) => setReason(event.target.value)}
        />
      </div>

      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}

      <div className="flex justify-end gap-2">
        <Button
          type="button"
          variant="outline"
          onClick={() => navigate(initial ? `/team/templates/${initial.id}` : "/team/templates")}
        >
          Cancel
        </Button>
        <Button type="submit" disabled={saving}>
          {saving ? "Saving..." : initial ? "Save template" : "Create template"}
        </Button>
      </div>
    </form>
  );
}
