import { createHmac } from "node:crypto";

/**
 * RFC 6238 TOTP (SHA-1, 6 digits, 30-second step), as used by the API and authenticator apps.
 * Test support only: it computes codes from the secret shown on the enrolment page.
 */

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const STEP_SECONDS = 30;
const DIGITS = 6;

/** Decodes RFC 4648 base32 (spaces and dashes ignored, case-insensitive). */
export function base32Decode(input: string): Buffer {
  const clean = input.replace(/[\s-]/g, "").toUpperCase().replace(/=+$/, "");
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const char of clean) {
    const index = BASE32_ALPHABET.indexOf(char);
    if (index < 0) throw new Error(`Invalid base32 character "${char}"`);
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** The time step (30-second counter) for a Unix time in milliseconds. */
export function timeStep(nowMs: number = Date.now()): number {
  return Math.floor(nowMs / 1000 / STEP_SECONDS);
}

/** The 6-digit code for one time step. */
export function totpForStep(secretBase32: string, step: number): string {
  const counter = Buffer.alloc(8);
  // The counter is 64-bit big-endian. Steps fit comfortably in 53 bits, so the high word is zero.
  counter.writeUInt32BE(Math.floor(step / 0x1_0000_0000), 0);
  counter.writeUInt32BE(step >>> 0, 4);
  const digest = createHmac("sha1", base32Decode(secretBase32)).update(counter).digest();
  const offset = (digest[digest.length - 1] ?? 0) & 0x0f;
  const binary =
    ((digest[offset] ?? 0) & 0x7f) * 0x1000000 +
    ((digest[offset + 1] ?? 0) & 0xff) * 0x10000 +
    ((digest[offset + 2] ?? 0) & 0xff) * 0x100 +
    ((digest[offset + 3] ?? 0) & 0xff);
  return (binary % 10 ** DIGITS).toString().padStart(DIGITS, "0");
}

/** The code for the current time step. */
export function currentTotp(
  secretBase32: string,
  nowMs: number = Date.now(),
): { code: string; step: number } {
  const step = timeStep(nowMs);
  return { code: totpForStep(secretBase32, step), step };
}

/**
 * The API rejects a code that was already used. Waits until the clock has moved past `usedStep`, then
 * returns the code for the new step. Use it for every code after the first one for the same user.
 */
export async function nextFreshTotp(
  secretBase32: string,
  usedStep: number | undefined,
): Promise<{ code: string; step: number }> {
  let now = Date.now();
  while (usedStep !== undefined && timeStep(now) <= usedStep) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    now = Date.now();
  }
  return currentTotp(secretBase32, now);
}
