import type { ReactNode } from "react";
import { ForbiddenState } from "@/components/states/forbidden-state";
import { useAuthenticatedUser } from "@/features/auth/use-auth";
import { canSee } from "./access";
import type { NavGate } from "./nav-config";

/**
 * Cosmetic gate for a screen: the same gate as its nav item. The API still answers 403 for any
 * request the user is not allowed to make; this only avoids rendering a screen that cannot load.
 */
export function RequirePermission({ gate, children }: { gate: NavGate; children: ReactNode }) {
  const user = useAuthenticatedUser();
  if (!canSee(user, gate)) return <ForbiddenState />;
  return <>{children}</>;
}
