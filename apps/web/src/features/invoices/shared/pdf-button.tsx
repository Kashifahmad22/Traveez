import { useState } from "react";
import { Button } from "@/components/ui/button";
import { downloadBlob } from "@/features/quotations/share/pdf-actions";
import { invoiceReadMessage } from "../messages";

/**
 * Downloads a stored PDF through the API client (never a plain link, so the session cookie applies). The file name
 * is built from the document number the server returned. A failure is shown in plain words.
 */
export function PdfButton({
  label,
  fileName,
  load,
}: {
  label: string;
  fileName: string;
  load: () => Promise<Blob>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);

  const run = async () => {
    setBusy(true);
    setError(undefined);
    try {
      downloadBlob(await load(), fileName);
    } catch (failure) {
      setError(invoiceReadMessage(failure));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-1">
      <Button type="button" variant="outline" onClick={() => void run()} disabled={busy}>
        {busy ? "Preparing PDF..." : label}
      </Button>
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
