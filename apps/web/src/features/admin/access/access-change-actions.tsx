import { useQueryClient } from "@tanstack/react-query";
import type { EmployeeAccessConfig } from "@ghar/contracts";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { adminApi } from "../api/admin-api";
import { adminKeys } from "../query-keys";
import { ApplyTemplateDialog } from "./apply-template-dialog";
import { ConflictPanel } from "./conflict-panel";
import { CopyFromDialog } from "./copy-from-dialog";

export interface AccessChangeActionsProps {
  employeeId: string;
  employeeName: string;
  config: EmployeeAccessConfig;
  /** True while the grid has unsaved manual edits; both actions wait for them to be saved or discarded. */
  dirty: boolean;
  /** Replaces the editor's access with the server's saved access (no optimistic update). */
  onApplied: (saved: EmployeeAccessConfig) => void;
}

/**
 * "Apply template" and "Copy from employee". Both preview on the server, require a reason and send the
 * loaded permissions version. Shown only to viewers who can edit this employee's access (the API enforces).
 */
export function AccessChangeActions({
  employeeId,
  employeeName,
  config,
  dirty,
  onApplied,
}: AccessChangeActionsProps) {
  const queryClient = useQueryClient();
  const [dialog, setDialog] = useState<"template" | "copy" | undefined>();
  const [conflict, setConflict] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [notice, setNotice] = useState<string | undefined>();

  function finish(saved: EmployeeAccessConfig, message: string) {
    setDialog(undefined);
    setConflict(false);
    setNotice(message);
    onApplied(saved);
    void queryClient.invalidateQueries({ queryKey: adminKeys.employee(employeeId) });
    void queryClient.invalidateQueries({ queryKey: ["admin", "employees"] });
    void queryClient.invalidateQueries({ queryKey: adminKeys.accessReview(employeeId) });
  }

  async function reloadLatest() {
    setRefreshing(true);
    try {
      await queryClient.fetchQuery({
        queryKey: adminKeys.access(employeeId),
        queryFn: () => adminApi.getAccess(employeeId),
        staleTime: 0,
      });
      setConflict(false);
    } finally {
      setRefreshing(false);
    }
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
        <Button variant="outline" disabled={dirty} onClick={() => setDialog("template")}>
          Apply template
        </Button>
        <Button variant="outline" disabled={dirty} onClick={() => setDialog("copy")}>
          Copy from employee
        </Button>
      </div>
      {notice ? (
        <p role="status" className="text-sm text-success">
          {notice}
        </p>
      ) : null}
      {conflict ? <ConflictPanel busy={refreshing} onReload={() => void reloadLatest()} /> : null}

      {dialog === "template" ? (
        <ApplyTemplateDialog
          employeeId={employeeId}
          config={config}
          onClose={() => setDialog(undefined)}
          onApplied={(saved, templateName) => finish(saved, `Template ${templateName} applied.`)}
          onConflict={() => {
            setDialog(undefined);
            setConflict(true);
          }}
        />
      ) : null}
      {dialog === "copy" ? (
        <CopyFromDialog
          employeeId={employeeId}
          employeeName={employeeName}
          config={config}
          onClose={() => setDialog(undefined)}
          onCopied={(saved, sourceName) => finish(saved, `Access copied from ${sourceName}.`)}
          onConflict={() => {
            setDialog(undefined);
            setConflict(true);
          }}
        />
      ) : null}
    </section>
  );
}
