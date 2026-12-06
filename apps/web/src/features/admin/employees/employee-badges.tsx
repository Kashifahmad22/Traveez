import { Badge, type BadgeTone } from "@/components/ui/badge";
import type { USER_STATUSES } from "@ghar/contracts";

export type UserStatus = (typeof USER_STATUSES)[number];

export const STATUS_LABELS: Record<UserStatus, string> = {
  INVITED: "Invited",
  ACTIVE: "Active",
  SUSPENDED: "Suspended",
  DEACTIVATED: "Deactivated",
};

const STATUS_TONES: Record<UserStatus, BadgeTone> = {
  INVITED: "info",
  ACTIVE: "success",
  SUSPENDED: "warning",
  DEACTIVATED: "danger",
};

export function StatusBadge({ status }: { status: UserStatus }) {
  return <Badge tone={STATUS_TONES[status]}>{STATUS_LABELS[status]}</Badge>;
}

export function OwnerBadge() {
  return <Badge tone="info">Owner</Badge>;
}
