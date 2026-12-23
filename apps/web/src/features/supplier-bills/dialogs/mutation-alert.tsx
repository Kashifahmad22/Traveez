import { billWriteMessage } from "../messages";

/** A failed bill write, in plain words. What the user typed stays on screen. */
export function BillMutationAlert({ error, kind }: { error: unknown; kind: "payment" | "other" }) {
  if (!error) return null;
  return (
    <div
      role="alert"
      className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-danger"
    >
      {billWriteMessage(error, kind)}
    </div>
  );
}
