import { useMutation, useQuery } from "@tanstack/react-query";
import type { EmployeeAccessConfig, EmployeeSummary } from "@ghar/contracts";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { adminApi } from "../api/admin-api";
import { FORBIDDEN_CHANGE_MESSAGE, mutationErrorMessage } from "../api-messages";
import { adminKeys } from "../query-keys";
import { isForbiddenError, isVersionConflict } from "./access-action-errors";
import { isReasonValid, ReviewPanel, type AccessPreview } from "./review-panel";

export interface CopyFromDialogProps {
  employeeId: string;
  employeeName: string;
  /**
   * permissionsVersion of the access the editor shows as saved (owned by AccessEditor). The preview must
   * match it, and the copy sends exactly the version that was previewed.
   */
  baseVersion: number;
  onClose: () => void;
  onCopied: (saved: EmployeeAccessConfig, sourceName: string) => void;
  onConflict: () => void;
}

const SEARCH_PAGE_SIZE = 10;

/**
 * Copy the access of another employee onto this one. The copy replaces this employee's access (there is
 * no merge mode), so the dialog says so and the review shows the exact change before the reason step.
 */
export function CopyFromDialog(props: CopyFromDialogProps) {
  return (
    <Dialog
      open
      size="lg"
      onClose={props.onClose}
      title="Copy access from another employee"
      description="Copies that employee's module access, sensitive data and discount limit onto this employee."
    >
      <CopyFromForm {...props} />
    </Dialog>
  );
}

function CopyFromForm({
  employeeId,
  employeeName,
  baseVersion,
  onClose,
  onCopied,
  onConflict,
}: CopyFromDialogProps) {
  const [text, setText] = useState("");
  const [searched, setSearched] = useState("");
  const [source, setSource] = useState<EmployeeSummary | undefined>();
  const [review, setReview] = useState<AccessPreview | undefined>();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | undefined>();

  const searchQuery = { q: searched, page: 1, pageSize: SEARCH_PAGE_SIZE };
  const search = useQuery({
    queryKey: adminKeys.employees(searchQuery),
    queryFn: ({ signal }) => adminApi.listEmployees(searchQuery, signal),
    enabled: searched.length > 0,
  });
  const previewMutation = useMutation({
    mutationFn: (sourceEmployeeId: string) =>
      adminApi.previewAccess(employeeId, { source: "employee", sourceEmployeeId }),
  });
  const copyMutation = useMutation({
    // The version is the one the preview was checked against, never a newer one fetched meanwhile.
    mutationFn: (input: { sourceEmployeeId: string; previewedVersion: number }) =>
      adminApi.copyAccessFrom(employeeId, {
        sourceEmployeeId: input.sourceEmployeeId,
        expectedPermissionsVersion: input.previewedVersion,
        reason: reason.trim(),
      }),
  });

  // Owners and the employee being edited are never offered as a source; the API decides anyway.
  const candidates = (search.data?.items ?? []).filter(
    (candidate) => candidate.id !== employeeId && !candidate.isOwner,
  );
  const canCopy = review !== undefined && review.violations.length === 0 && isReasonValid(reason);

  function onSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSearched(text.trim());
  }

  async function chooseSource(candidate: EmployeeSummary) {
    setError(undefined);
    setSource(candidate);
    setReview(undefined);
    try {
      const response = await previewMutation.mutateAsync(candidate.id);
      if (response.currentPermissionsVersion !== baseVersion) {
        // The access changed since the editor loaded it: same recovery as a 409 (nothing copied).
        onConflict();
        return;
      }
      setReview(response);
    } catch (failure) {
      setError(
        isForbiddenError(failure) ? FORBIDDEN_CHANGE_MESSAGE : mutationErrorMessage(failure),
      );
    }
  }

  async function onCopy() {
    if (!source || !canCopy || !review) return;
    setError(undefined);
    try {
      const saved = await copyMutation.mutateAsync({
        sourceEmployeeId: source.id,
        previewedVersion: review.currentPermissionsVersion,
      });
      onCopied(saved, source.name);
    } catch (failure) {
      if (isVersionConflict(failure)) {
        onConflict();
        return;
      }
      setError(
        isForbiddenError(failure) ? FORBIDDEN_CHANGE_MESSAGE : mutationErrorMessage(failure),
      );
    }
  }

  return (
    <div className="space-y-5">
      <form
        role="search"
        aria-label="Find an employee to copy from"
        onSubmit={onSearch}
        className="flex flex-wrap items-end gap-3"
      >
        <div className="min-w-0 flex-1 space-y-2">
          <Label htmlFor="copy-from-search">Name, email or code</Label>
          <Input
            id="copy-from-search"
            type="search"
            autoComplete="off"
            maxLength={100}
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
        </div>
        <Button type="submit" variant="outline" disabled={text.trim().length === 0}>
          Search
        </Button>
      </form>

      {searched.length > 0 && !source ? (
        search.isPending ? (
          <p role="status" className="text-sm text-muted-foreground">
            Searching...
          </p>
        ) : search.isError ? (
          <p role="alert" className="text-sm text-danger">
            {mutationErrorMessage(search.error)}
          </p>
        ) : candidates.length === 0 ? (
          <p role="status" className="text-sm text-muted-foreground">
            No matching employees to copy from.
          </p>
        ) : (
          <ul
            aria-label="Matching employees"
            className="divide-y divide-border rounded-md border border-border"
          >
            {candidates.map((candidate) => (
              <li key={candidate.id}>
                <button
                  type="button"
                  className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                  onClick={() => void chooseSource(candidate)}
                >
                  <span className="font-medium">{candidate.name}</span>
                  <span className="text-muted-foreground">{candidate.email}</span>
                </button>
              </li>
            ))}
          </ul>
        )
      ) : null}

      {source ? (
        <div className="space-y-4">
          <p className="text-sm font-medium text-foreground">
            This replaces {employeeName}&apos;s access with {source.name}&apos;s access.
          </p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setSource(undefined);
              setReview(undefined);
            }}
          >
            Choose a different employee
          </Button>
          {previewMutation.isPending ? (
            <p role="status" className="text-sm text-muted-foreground">
              Checking...
            </p>
          ) : null}
          {review ? (
            <ReviewPanel
              response={review}
              reason={reason}
              onReasonChange={setReason}
              canSave={canCopy}
              saving={copyMutation.isPending}
              onSave={() => void onCopy()}
              submitLabel="Copy access"
              savingLabel="Copying..."
            />
          ) : null}
        </div>
      ) : null}

      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
      <div className="flex justify-end">
        <Button variant="outline" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
