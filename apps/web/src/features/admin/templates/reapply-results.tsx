import type { ApplyMode } from "../access/apply-mode-field";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import type { AdminApi } from "../api/admin-api";

export type ReapplyResponse = Awaited<ReturnType<AdminApi["reapplyTemplate"]>>;

/** What the dialog hands back after a successful re-apply: the server's per-employee results plus labels. */
export interface ReapplyOutcome {
  templateName: string;
  mode: ApplyMode;
  results: ReapplyResponse["results"];
  /** Names from the employee list caches. An id with no cached name is shown as the id. */
  names: ReadonlyMap<string, string>;
}

const OUTCOME: Record<
  ReapplyResponse["results"][number]["outcome"],
  { label: string; tone: BadgeTone }
> = {
  UPDATED: { label: "Updated", tone: "success" },
  UNCHANGED: { label: "Unchanged", tone: "neutral" },
  SKIPPED: { label: "Skipped", tone: "warning" },
};

export function ReapplyResults({ outcome }: { outcome: ReapplyOutcome }) {
  const counts = { UPDATED: 0, UNCHANGED: 0, SKIPPED: 0 };
  for (const row of outcome.results) counts[row.outcome] += 1;
  return (
    <section
      aria-labelledby="reapply-results-heading"
      className="space-y-3 rounded-md border border-border bg-surface p-4"
    >
      <h2 id="reapply-results-heading" className="text-base font-semibold text-foreground">
        Re-apply results
      </h2>
      <p className="text-sm text-foreground">
        {outcome.templateName} · {outcome.mode === "replace" ? "Replace" : "Merge"} ·{" "}
        {counts.UPDATED} updated, {counts.UNCHANGED} unchanged, {counts.SKIPPED} skipped
      </p>
      {outcome.results.length === 0 ? (
        <p role="status" className="text-sm text-muted-foreground">
          No employees have access set from this template, so nothing was re-applied.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[480px] text-left text-sm">
            <caption className="sr-only">Re-apply outcome for each employee</caption>
            <thead className="bg-muted text-muted-foreground">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">
                  Employee
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Outcome
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Note
                </th>
              </tr>
            </thead>
            <tbody>
              {outcome.results.map((row) => (
                <tr key={row.employeeId} className="border-t border-border">
                  <td className="px-3 py-2">
                    {outcome.names.get(row.employeeId) ?? row.employeeId}
                  </td>
                  <td className="px-3 py-2">
                    <Badge tone={OUTCOME[row.outcome].tone}>{OUTCOME[row.outcome].label}</Badge>
                  </td>
                  <td className="px-3 py-2 text-muted-foreground">{row.reason ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
