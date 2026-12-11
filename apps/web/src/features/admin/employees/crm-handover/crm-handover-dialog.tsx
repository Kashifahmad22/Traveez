import { Dialog } from "@/components/ui/dialog";
import type { EmployeeDetail } from "@ghar/contracts";
import { CrmHandoverForm } from "./crm-handover-form";

export interface CrmHandoverDialogProps {
  employee: Pick<EmployeeDetail, "id" | "name">;
  onClose: () => void;
  onDone: (summary: string) => void;
}

/** The "Hand over CRM work" wizard (CRM-6). Mounted only while open, so each opening starts clean. */
export function CrmHandoverDialog({ employee, onClose, onDone }: CrmHandoverDialogProps) {
  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title="Hand over CRM work"
      description={`Move ${employee.name}'s customers, enquiries and open follow-ups to colleagues.`}
    >
      <CrmHandoverForm employeeId={employee.id} onCancel={onClose} onDone={onDone} />
    </Dialog>
  );
}
