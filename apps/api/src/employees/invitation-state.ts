import type { Prisma } from "../generated/prisma/client";

/**
 * Invitation lifecycle rules, shared by the employee activation card (GET /employees/:id/activation)
 * and the dashboard invitation counts (GET /dashboard/summary), so both always agree.
 */
export type InvitationState = "USED" | "REVOKED" | "EXPIRED" | "PENDING";

export function invitationState(
  inv: { usedAt: Date | null; revokedAt: Date | null; expiresAt: Date },
  now: Date,
): InvitationState {
  if (inv.usedAt) return "USED";
  if (inv.revokedAt) return "REVOKED";
  if (inv.expiresAt <= now) return "EXPIRED";
  return "PENDING";
}

/** "Latest invitation" means newest by creation time, ties broken by id (UUIDv7). */
export const LATEST_INVITATION_FIRST = [
  { createdAt: "desc" },
  { id: "desc" },
] as const satisfies Prisma.UserInvitationOrderByWithRelationInput[];
