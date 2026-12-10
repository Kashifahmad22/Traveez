import { useState } from "react";
import { Button } from "@/components/ui/button";
import type { DownloadedFile } from "@/lib/api/client";
import { saveBlob } from "@/lib/download";
import { exportErrorMessage } from "./export-messages";

export interface ExportCsvButtonProps {
  /** Fetches the server's CSV for the current filters. The server names the file. */
  run: () => Promise<DownloadedFile>;
  /** Accessible name of the button, for example "Export CSV". */
  label?: string;
}

/**
 * Downloads a server-built CSV. The button shows progress while the request runs and a status line
 * afterwards (the saved name, or the mapped error). No CSV is built in the browser.
 */
export function ExportCsvButton({ run, label = "Export CSV" }: ExportCsvButtonProps) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<
    { tone: "success" | "danger"; text: string } | undefined
  >();

  async function onClick() {
    setBusy(true);
    setMessage(undefined);
    try {
      const file = await run();
      saveBlob(file.blob, file.filename);
      setMessage({ tone: "success", text: `Downloaded ${file.filename}.` });
    } catch (error) {
      setMessage({ tone: "danger", text: exportErrorMessage(error) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <Button
        variant="outline"
        onClick={() => void onClick()}
        disabled={busy}
        aria-busy={busy || undefined}
      >
        {busy ? "Preparing CSV..." : label}
      </Button>
      {message ? (
        <p
          role={message.tone === "danger" ? "alert" : "status"}
          className={message.tone === "danger" ? "text-sm text-danger" : "text-sm text-success"}
        >
          {message.text}
        </p>
      ) : null}
    </div>
  );
}
