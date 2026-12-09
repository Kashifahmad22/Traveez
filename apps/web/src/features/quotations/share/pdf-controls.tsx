import type { QuotationPdf } from "@ghar/contracts";
import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { formatDateTime } from "@/lib/format-date";
import { quotationsApi } from "../api/quotations-api";
import { quotationKeys } from "../query-keys";
import { quotationMutationMessage } from "../messages";
import { downloadBlob, pdfFileName } from "./pdf-actions";

export interface PdfControlsProps {
  quotationId: string;
  quotationNumber: string;
  versionNo: number;
  /** The stored PDF of this version, or null when none exists yet. */
  pdf: QuotationPdf | null;
}

/**
 * Generate, preview and download the PDF of one APPROVED version. Generating is idempotent: the API returns
 * the stored file when one exists. The bytes come through the API client as a Blob, never a plain link, so the
 * session cookie and the no-store policy still apply.
 */
export function PdfControls({ quotationId, quotationNumber, versionNo, pdf }: PdfControlsProps) {
  const queryClient = useQueryClient();
  const [stored, setStored] = useState<QuotationPdf | null>(pdf);
  const [busy, setBusy] = useState<"generate" | "preview" | "download" | null>(null);
  const [error, setError] = useState<string | undefined>();
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const cached = useRef<Blob | null>(null);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  async function loadBlob(): Promise<Blob> {
    if (!cached.current) {
      cached.current = await quotationsApi.pdfBlob(quotationId, versionNo);
    }
    return cached.current;
  }

  async function run(kind: "generate" | "preview" | "download", task: () => Promise<void>) {
    setError(undefined);
    setBusy(kind);
    try {
      await task();
    } catch (failure) {
      setError(quotationMutationMessage(failure));
    } finally {
      setBusy(null);
    }
  }

  function generate() {
    return run("generate", async () => {
      const result = await quotationsApi.generatePdf(quotationId, versionNo);
      setStored(result.pdf);
      cached.current = null;
      void queryClient.invalidateQueries({ queryKey: quotationKeys.detail(quotationId) });
    });
  }

  function preview() {
    return run("preview", async () => {
      const blob = await loadBlob();
      setPreviewUrl(URL.createObjectURL(blob));
    });
  }

  function download() {
    return run("download", async () => {
      const blob = await loadBlob();
      downloadBlob(blob, pdfFileName(quotationNumber, versionNo));
    });
  }

  function closePreview() {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(null);
  }

  return (
    <div className="space-y-3 rounded-md border border-border bg-surface p-4">
      <h3 className="text-sm font-medium text-foreground">PDF of version {versionNo}</h3>
      {stored ? (
        <>
          <p className="text-sm text-muted-foreground">
            Generated {formatDateTime(stored.createdAt)} by {stored.createdBy.name}. The file is
            fixed for this version; generating again returns the same PDF.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => void preview()}
              disabled={busy !== null}
            >
              {busy === "preview" ? "Opening..." : "Preview PDF"}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => void download()}
              disabled={busy !== null}
            >
              {busy === "download" ? "Downloading..." : "Download PDF"}
            </Button>
          </div>
        </>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm text-muted-foreground">No PDF yet for this version.</p>
          <Button
            type="button"
            variant="outline"
            onClick={() => void generate()}
            disabled={busy !== null}
          >
            {busy === "generate" ? "Generating..." : "Generate PDF"}
          </Button>
        </div>
      )}
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
      <Dialog
        open={previewUrl !== null}
        onClose={closePreview}
        title={`Preview: ${pdfFileName(quotationNumber, versionNo)}`}
        size="lg"
      >
        {previewUrl ? (
          <iframe
            title="Quotation PDF preview"
            src={previewUrl}
            className="h-[70vh] w-full rounded border border-border"
          />
        ) : null}
        <div className="mt-3 flex justify-end">
          <Button type="button" variant="outline" onClick={closePreview}>
            Close preview
          </Button>
        </div>
      </Dialog>
    </div>
  );
}
