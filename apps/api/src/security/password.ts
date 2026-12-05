/**
 * Password hashing with Argon2id (OWASP Password Storage Cheat Sheet, 2024+ guidance:
 * m=19 MiB, t=2, p=1 minimum; we use m=64 MiB, t=3, p=1 which is still ~100 ms on a small VM).
 * Parameters are encoded in each hash, so they can be raised later; `needsRehash` upgrades on login.
 */
import argon2 from "argon2";

export const ARGON2_PARAMS = {
  type: argon2.argon2id,
  memoryCost: 65_536, // KiB
  timeCost: 3,
  parallelism: 1,
} as const;

export async function hashPassword(plain: string): Promise<string> {
  return argon2.hash(plain, ARGON2_PARAMS);
}

/** Returns false (never throws) for malformed hashes so callers cannot leak details. */
export async function verifyPassword(hash: string, plain: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, plain);
  } catch {
    return false;
  }
}

export function needsRehash(hash: string): boolean {
  try {
    return argon2.needsRehash(hash, ARGON2_PARAMS);
  } catch {
    return true;
  }
}

let dummyHash: Promise<string> | undefined;
/**
 * Spend the same work when the user does not exist (or is inactive) so response time does not
 * reveal which emails are registered.
 */
export async function burnPasswordCheck(plain: string): Promise<false> {
  dummyHash ??= hashPassword("dummy-password-for-timing-equalisation");
  await verifyPassword(await dummyHash, plain);
  return false;
}
