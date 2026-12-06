import { MODULES } from "@ghar/contracts";
import { Badge } from "@/components/ui/badge";
import {
  ACTION_LABELS,
  MODULE_LABELS,
  SCOPE_LABELS,
  SENSITIVE_LABELS,
  bpsToPercentText,
} from "../access/access-model";
import type { AccessReview } from "./review-types";

type Effective = AccessReview["effective"];

/**
 * What the employee can do right now, as the API reports it. Grants are grouped by module with scope labels;
 * sensitive keys use the warning style. Nothing is computed here beyond grouping and labels.
 */
export function EffectiveAccess({ effective }: { effective: Effective }) {
  return (
    <section aria-labelledby="effective-access-heading" className="space-y-4">
      <h2 id="effective-access-heading" className="text-lg font-semibold text-foreground">
        Effective access
      </h2>

      {effective.isOwner ? (
        <p className="text-sm font-medium text-foreground">Full access (owner)</p>
      ) : (
        <GrantList grants={effective.grants} />
      )}

      <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
        <div>
          <dt className="font-medium text-foreground">Sensitive data</dt>
          <dd className="mt-1 flex flex-wrap gap-2">
            {effective.sensitive.length === 0 ? (
              <span className="text-muted-foreground">None</span>
            ) : (
              effective.sensitive.map((key) => (
                <Badge key={key} tone="warning">
                  {SENSITIVE_LABELS[key].label}
                </Badge>
              ))
            )}
          </dd>
        </div>
        <div>
          <dt className="font-medium text-foreground">Maximum discount</dt>
          <dd className="text-muted-foreground">{bpsToPercentText(effective.maxDiscountBps)}%</dd>
        </div>
        <div>
          <dt className="font-medium text-foreground">Two-step verification required</dt>
          <dd className="text-muted-foreground">{yesNo(effective.secondFactorRequired)}</dd>
        </div>
        <div>
          <dt className="font-medium text-foreground">Two-step verification set up</dt>
          <dd className="text-muted-foreground">{yesNo(effective.totpEnabled)}</dd>
        </div>
        <div>
          <dt className="font-medium text-foreground">Active sessions</dt>
          <dd className="text-muted-foreground">{effective.activeSessions}</dd>
        </div>
        <div>
          <dt className="font-medium text-foreground">Permissions version</dt>
          <dd className="text-muted-foreground">{effective.permissionsVersion}</dd>
        </div>
      </dl>
    </section>
  );
}

function yesNo(value: boolean): string {
  return value ? "Yes" : "No";
}

function GrantList({ grants }: { grants: Effective["grants"] }) {
  const groups = MODULES.map((module) => ({
    module,
    grants: grants.filter((grant) => grant.module === module),
  })).filter((group) => group.grants.length > 0);

  if (groups.length === 0) {
    return <p className="text-sm text-muted-foreground">No module access.</p>;
  }
  return (
    <ul className="space-y-1 text-sm">
      {groups.map(({ module, grants: moduleGrants }) => (
        <li key={module}>
          <span className="font-medium text-foreground">{MODULE_LABELS[module]}:</span>{" "}
          <span className="text-muted-foreground">
            {moduleGrants
              .map((grant) => `${ACTION_LABELS[grant.action]} (${SCOPE_LABELS[grant.scope]})`)
              .join(", ")}
          </span>
        </li>
      ))}
    </ul>
  );
}
