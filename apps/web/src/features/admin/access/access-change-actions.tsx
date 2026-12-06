import { useQueryClient } from "@tanstack/react-query";
import type { EmployeeAccessConfig } from "@ghar/contracts";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { adminKeys } from "../query-keys";
import { ApplyTemplateDialog } from "./apply-template-dialog";
import { CopyFromDialog } from "./copy-from-dialog";

export type AccessActionKind = "template" | "copy";

export interface AccessChangeActionsProps {
  employeeId: string;
  employeeName: string;
  /**
   * permissionsVersion of the access AccessEditor shows as saved. AccessEditor owns the access state
   * (baseline, version and conflict); this component only starts operations against that version.
   */
  baseVersion: number;
  /** True while the grid has unsaved manual edits; both actions wait for them to be saved or discarded. */
  dirty: boolean;
  /** True while AccessEditor shows a conflict; nothing can start until the user reloads. */
  blocked: boolean;
  /** Replaces the editor's access with the server's saved access (no optimistic update). */
  onApplied: (saved: EmployeeAccessConfig) => void;
  /** 409, or a preview that found newer access: AccessEditor shows the single conflict panel. */
  onConflict: (kind: AccessActionKind) => void;
}

/**
 * "Apply template" and "Copy from employee". Both preview on the server, require a reason and send the
 * version that was previewed. Shown only to viewers who can edit this employee's access (the API enforces).
 */
export function AccessChangeActions({
  employeeId,
  employeeName,
  baseVersion,
  dirty,
  blocked,
  onApplied,
  onConflict,
}: AccessChangeActionsProps) {
  const queryClient = useQueryClient();
  const [dialog, setDialog] = useState<AccessActionKind | undefined>();
  const [notice, setNotice] = useState<string | undefined>();
  const disabled = dirty || blocked;

  function finish(saved: EmployeeAccessConfig, message: string) {
    setDialog(undefined);
    setNotice(message);
    onApplied(saved);
    void queryClient.invalidateQueries({ queryKey: adminKeys.employee(employeeId) });
    void queryClient.invalidateQueries({ queryKey: ["admin", "employees"] });
    void queryClient.invalidateQueries({ queryKey: adminKeys.accessReview(employeeId) });
  }

  function conflict(kind: AccessActionKind) {
    setDialog(undefined);
    setNotice(undefined);
    onConflict(kind);
  }

  return (
    <section
      aria-labelledby="access-actions-heading"
      className="space-y-3 rounded-md border border-border bg-surface p-4"
    >
      <h3 id="access-actions-heading" className="text-base font-semibold text-foreground">
        Set access from
      </h3>
      {dirty ? (
        <p className="text-sm text-muted-foreground">Save or discard your changes first.</p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" disabled={disabled} onClick={() => setDialog("template")}>
          Apply template
        </Button>
        <Button variant="outline" disabled={disabled} onClick={() => setDialog("copy")}>
          Copy from employee
        </Button>
      </div>
      {notice ? (
        <p role="status" className="text-sm text-success">
          {notice}
        </p>
      ) : null}

      {dialog === "template" ? (
        <ApplyTemplateDialog
          employeeId={employeeId}
          baseVersion={baseVersion}
          onClose={() => setDialog(undefined)}
          onApplied={(saved, templateName) => finish(saved, `Template ${templateName} applied.`)}
          onConflict={() => conflict("template")}
        />
      ) : null}
      {dialog === "copy" ? (
        <CopyFromDialog
          employeeId={employeeId}
          employeeName={employeeName}
          baseVersion={baseVersion}
          onClose={() => setDialog(undefined)}
          onCopied={(saved, sourceName) => finish(saved, `Access copied from ${sourceName}.`)}
          onConflict={() => conflict("copy")}
        />
      ) : null}
    </section>
  );
}
