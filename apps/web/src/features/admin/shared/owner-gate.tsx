import type { ReactNode } from "react";
import { ForbiddenState } from "@/components/states/forbidden-state";
import { useAuthenticatedUser } from "@/features/auth/use-auth";

/**
 * Owner-only screens (D-046). Children mount only for the owner, so their queries never run for anyone
 * else. Cosmetic: the API's @OwnerOnly() is what actually refuses the request.
 */
export function OwnerGate({ children }: { children: ReactNode }) {
  const user = useAuthenticatedUser();
  if (!user.isOwner) return <ForbiddenState />;
  return <>{children}</>;
}
