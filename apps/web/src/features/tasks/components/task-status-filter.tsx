import { TASK_STATUSES, type TaskStatus } from "@ghar/contracts";
import { useId } from "react";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { TASK_STATUS_LABELS } from "../labels";

/** Open, done or cancelled. Open is the default everywhere. */
export function TaskStatusFilter({
  value,
  onChange,
}: {
  value: TaskStatus;
  onChange: (next: TaskStatus) => void;
}) {
  const id = useId();
  return (
    <div className="flex items-center gap-2">
      <Label htmlFor={id} className="text-sm text-muted-foreground">
        Status
      </Label>
      <Select
        id={id}
        className="w-40"
        value={value}
        onChange={(event) => onChange(event.target.value as TaskStatus)}
      >
        {TASK_STATUSES.map((status) => (
          <option key={status} value={status}>
            {TASK_STATUS_LABELS[status]}
          </option>
        ))}
      </Select>
    </div>
  );
}
