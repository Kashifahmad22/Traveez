import { useState } from "react";
import { FINANCE_REGISTERS, type FinanceRegister } from "@ghar/contracts";
import { ForbiddenState } from "@/components/states/forbidden-state";
import { useAuthenticatedUser } from "@/features/auth/use-auth";
import { saveBlob } from "@/lib/download";
import { financeExportsApi } from "./api/finance-exports-api";
import { DateRangeFields } from "./date-range-fields";
import { defaultDateRange, validateDateRange, type DateRangeErrors } from "./date-range";
import { financeExportErrorMessage } from "./messages";
import { downloadableRegisters } from "./permissions";
import { REGISTER_COPY } from "./registers";
import { RegisterCard, type RegisterStatus } from "./register-card";

export const FINANCE_EXPORTS_NOTE =
  "Draft invoices are included and marked as drafts. GSTR-1 files come after your CA signs off. The TCS register is provisional until your CA confirms the TCS rules.";

/**
 * Accountant exports (FIN-005): a date range and one download per register the user may see. Each
 * download is a server-built CSV saved under the name the server sends. The API checks every request.
 */
export function FinanceExportsPage() {
  const user = useAuthenticatedUser();
  const registers = downloadableRegisters(user);
  const [range, setRange] = useState(() => defaultDateRange());
  const [rangeErrors, setRangeErrors] = useState<DateRangeErrors>({});
  const [statuses, setStatuses] = useState<Partial<Record<FinanceRegister, RegisterStatus>>>({});

  if (registers.length === 0) return <ForbiddenState />;

  const updateRange = (field: "from" | "to", value: string) => {
    setRange((current) => ({ ...current, [field]: value }));
    setRangeErrors({});
    setStatuses({});
  };

  const setStatus = (register: FinanceRegister, status: RegisterStatus) =>
    setStatuses((current) => ({ ...current, [register]: status }));

  async function download(register: FinanceRegister) {
    const checked = validateDateRange(range.from, range.to);
    if (!checked.ok) {
      setRangeErrors(checked.errors);
      return;
    }
    setRangeErrors({});
    setStatus(register, { tone: "pending" });
    try {
      const file = await financeExportsApi.download(register, checked.query);
      saveBlob(file.blob, file.filename);
      setStatus(register, {
        tone: "success",
        text: `${REGISTER_COPY[register].title} downloaded.`,
      });
    } catch (error) {
      setStatus(register, { tone: "danger", text: financeExportErrorMessage(error) });
    }
  }

  return (
    <section aria-labelledby="finance-exports-heading" className="space-y-6">
      <div className="space-y-2">
        <h1 id="finance-exports-heading" className="text-2xl font-semibold text-foreground">
          Accountant exports
        </h1>
        <p role="note" className="text-sm text-muted-foreground">
          {FINANCE_EXPORTS_NOTE}
        </p>
      </div>

      <DateRangeFields range={range} errors={rangeErrors} onChange={updateRange} />

      <div className="grid gap-4 md:grid-cols-2">
        {FINANCE_REGISTERS.filter((register) => registers.includes(register)).map((register) => (
          <RegisterCard
            key={register}
            register={register}
            status={statuses[register]}
            onDownload={(r) => void download(r)}
          />
        ))}
      </div>
    </section>
  );
}
