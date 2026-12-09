import { z } from "zod";

/**
 * Environment contract for the API process. Validated once at boot; the process refuses to start
 * when a value is missing or malformed. Values are never echoed back in error messages.
 */
export const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  DATABASE_URL: z.string().min(1),
  APP_ORIGIN: z.url(),
  /** HMAC key for CSRF tokens. Generate with `openssl rand -base64 48`. */
  SESSION_SECRET: z.string().min(32, { error: "must be at least 32 characters" }),
  /** AES-256-GCM key for encrypted columns (TOTP secrets): base64 of exactly 32 bytes. */
  FIELD_ENCRYPTION_KEY: z
    .string()
    .refine((v) => Buffer.from(v, "base64").length === 32, { error: "must be base64 of 32 bytes" }),
  /** Secure flag on cookies. Only disable for local http testing. */
  COOKIE_SECURE: z
    .enum(["true", "false"])
    .default("true")
    .transform((v) => v === "true"),
  /** Absolute session lifetime in hours. */
  SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(24).default(12),
  /** Optional path to a Chromium executable for quotation PDFs (default: Playwright's own build). */
  PDF_CHROMIUM_EXECUTABLE: z.string().trim().min(1).optional(),
});

export type Env = z.infer<typeof envSchema>;

export class EnvValidationError extends Error {
  constructor(readonly problems: readonly string[]) {
    super(`Invalid environment configuration:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
    this.name = "EnvValidationError";
  }
}

/** Parses `source` (normally process.env). Throws EnvValidationError listing key names only. */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = envSchema.safeParse(source);
  if (result.success) return result.data;
  const problems = result.error.issues.map((issue) => {
    const key = issue.path.map(String).join(".") || "(root)";
    return `${key}: ${issue.message}`;
  });
  throw new EnvValidationError(problems);
}
