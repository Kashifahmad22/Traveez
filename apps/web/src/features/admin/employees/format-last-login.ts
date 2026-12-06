import { formatDateTime } from "@/lib/format-date";

export function formatLastLogin(lastLoginAt: string | null): string {
  return lastLoginAt ? formatDateTime(lastLoginAt) : "Never";
}
