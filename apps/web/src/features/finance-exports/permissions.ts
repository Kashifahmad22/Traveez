import {
  FINANCE_EXPORT_SENSITIVE_KEY,
  FINANCE_REGISTERS,
  hasPermission,
  hasSensitive,
  permissionKey,
  type CurrentUser,
  type FinanceRegister,
} from "@ghar/contracts";

/** Whether the caller holds finance.export at all. The API checks every request; this only shapes the screen. */
export function hasFinanceExport(user: CurrentUser): boolean {
  return hasPermission(user, permissionKey("finance", "export"));
}

/** The registers the caller may download: finance.export plus each register's sensitive key. Cosmetic only. */
export function downloadableRegisters(user: CurrentUser): FinanceRegister[] {
  if (!hasFinanceExport(user)) return [];
  return FINANCE_REGISTERS.filter((register) =>
    hasSensitive(user, FINANCE_EXPORT_SENSITIVE_KEY[register]),
  );
}
