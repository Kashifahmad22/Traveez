import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { DestinationStream } from "pino";
import type { Env } from "../config/env";

/** Accepts a client-supplied correlation id only if it is short and printable (no log injection). */
const REQUEST_ID_PATTERN = /^[A-Za-z0-9._:-]{1,100}$/;

export function resolveRequestId(header: string | string[] | undefined): string {
  return typeof header === "string" && REQUEST_ID_PATTERN.test(header) ? header : randomUUID();
}

/** Keys that must never be logged, at any object depth up to MAX_REDACT_DEPTH levels. */
const SECRET_KEYS = ["password", "newPassword", "totpCode", "token", "secret"] as const;
/**
 * pino's redact paths cannot express "any depth" directly, so each key is listed at depths 0..N.
 * Objects nested deeper than this are not covered; keep log payloads shallow.
 */
const MAX_REDACT_DEPTH = 6;

const SECRET_KEY_PATHS = SECRET_KEYS.flatMap((key) =>
  Array.from({ length: MAX_REDACT_DEPTH + 1 }, (_, depth) =>
    [...Array.from({ length: depth }, () => "*"), key].join("."),
  ),
);

export const REDACT_PATHS: string[] = [
  "req.headers.cookie",
  "req.headers.authorization",
  'req.headers["x-csrf-token"]',
  'res.headers["set-cookie"]',
  ...SECRET_KEY_PATHS,
];

export interface LoggingOptions {
  env: Env;
  /** Test hook: where log lines go instead of stdout. */
  logStream?: DestinationStream;
}

/**
 * pino-http options for nestjs-pino. Request bodies are never logged (pino-http does not log them and
 * no custom serializer adds them). The request id is echoed in the x-request-id response header.
 */
export function buildPinoHttpOptions({ env, logStream }: LoggingOptions) {
  return {
    level: env.NODE_ENV === "production" ? "info" : "debug",
    genReqId: (req: IncomingMessage, res: ServerResponse): string => {
      const id = resolveRequestId(req.headers["x-request-id"]);
      res.setHeader("x-request-id", id);
      return id;
    },
    redact: { paths: REDACT_PATHS, censor: "[Redacted]" },
    ...(logStream ? { stream: logStream } : {}),
  };
}
