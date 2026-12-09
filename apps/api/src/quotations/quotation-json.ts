/**
 * JSON codec for stored engine output (QUO-001-BE). The engine works in bigint; the database keeps
 * JSON. Every bigint is written as `{"$bigint": "<digits>"}` and read back as a bigint, so a stored
 * result rebuilds the views exactly, with no float and no re-pricing. The marker never leaves the
 * server: views are always built from the decoded values.
 */
import type { Prisma } from "../generated/prisma/client";

const BIG = "$bigint";

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Encodes bigints (recursively) into the stored JSON form. */
export function encodeBig(v: unknown): unknown {
  if (typeof v === "bigint") return { [BIG]: v.toString() };
  if (Array.isArray(v)) return v.map(encodeBig);
  if (isPlainObject(v)) {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) {
      if (x !== undefined) out[k] = encodeBig(x);
    }
    return out;
  }
  return v;
}

/** Decodes the stored JSON form back into bigints (recursively). */
export function decodeBig<T = unknown>(v: unknown): T {
  return decodeValue(v) as T;
}

function decodeValue(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(decodeValue);
  if (isPlainObject(v)) {
    const keys = Object.keys(v);
    if (keys.length === 1 && keys[0] === BIG && typeof v[BIG] === "string") {
      if (!/^-?\d+$/.test(v[BIG])) throw new Error("stored bigint is not an integer string");
      return BigInt(v[BIG]);
    }
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) out[k] = decodeValue(x);
    return out;
  }
  return v;
}

/** Converts a value to the Prisma input JSON type (after bigint encoding). */
export function toJsonInput(v: unknown): Prisma.InputJsonValue {
  return encodeBig(v) as Prisma.InputJsonValue;
}
