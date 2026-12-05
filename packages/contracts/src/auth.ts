/**
 * Authentication contracts (ORC-003). Session cookies are httpOnly and never readable by the frontend;
 * these schemas cover only request/response bodies. Secrets are write-only: no response ever echoes a
 * password, session token or stored TOTP secret. The single exception is the one-time TOTP enrollment
 * secret the user must type or scan into their authenticator app.
 */
import { z } from "zod";
import { idSchema, instantSchema } from "./common.js";
import { currentUserSchema } from "./me.js";

export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;
export const TOTP_DIGITS = 6;
export const TOTP_PERIOD_SECONDS = 30;
/** Name of the httpOnly session cookie (value is an opaque random token; only its hash is stored). */
export const SESSION_COOKIE_NAME = "gb_session";
/** Name of the readable CSRF cookie and the header that must echo it on every mutation. */
export const CSRF_COOKIE_NAME = "gb_csrf";
export const CSRF_HEADER_NAME = "x-csrf-token";

const emailSchema = z
  .email()
  .max(254)
  .transform((e) => e.toLowerCase());

/** Login never reveals which part was wrong; length limits stop hashing-cost abuse. */
export const loginRequestSchema = z.strictObject({
  email: emailSchema,
  password: z.string().min(1).max(PASSWORD_MAX_LENGTH),
});
export type LoginRequest = z.infer<typeof loginRequestSchema>;

export const newPasswordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, {
    error: `Password must be at least ${PASSWORD_MIN_LENGTH} characters`,
  })
  .max(PASSWORD_MAX_LENGTH)
  .refine((p) => p.trim().length === p.length, {
    error: "Password must not start or end with spaces",
  })
  .refine((p) => new Set(p).size >= 5, { error: "Password is too repetitive" });

export const totpCodeSchema = z
  .string()
  .regex(new RegExp(`^[0-9]{${TOTP_DIGITS}}$`), { error: `Enter the ${TOTP_DIGITS}-digit code` });

/**
 * Login outcome. A session cookie is set in every case. Only AUTHENTICATED sessions grant access;
 * TOTP_REQUIRED / TOTP_ENROLLMENT_REQUIRED sessions can call only the TOTP endpoints and logout.
 */
export const loginResponseSchema = z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal("AUTHENTICATED"), user: currentUserSchema }),
  z.strictObject({ status: z.literal("TOTP_REQUIRED") }),
  z.strictObject({ status: z.literal("TOTP_ENROLLMENT_REQUIRED") }),
]);
export type LoginResponse = z.infer<typeof loginResponseSchema>;

export const totpVerifyRequestSchema = z.strictObject({ code: totpCodeSchema });

/** Returned once when enrollment starts. The secret is not retrievable afterwards. */
export const totpEnrollmentStartResponseSchema = z.strictObject({
  otpauthUrl: z.string().startsWith("otpauth://totp/"),
  secretBase32: z.string().regex(/^[A-Z2-7]{32}$/),
  expiresAt: instantSchema,
});

export const totpEnrollmentConfirmRequestSchema = z.strictObject({ code: totpCodeSchema });

export const changePasswordRequestSchema = z
  .strictObject({
    currentPassword: z.string().min(1).max(PASSWORD_MAX_LENGTH),
    newPassword: newPasswordSchema,
  })
  .refine((r) => r.currentPassword !== r.newPassword, {
    error: "New password must differ from the current one",
    path: ["newPassword"],
  });

export const csrfTokenResponseSchema = z.strictObject({ csrfToken: z.string().min(32).max(128) });

// ---- Employee lifecycle ----------------------------------------------------

export const inviteEmployeeRequestSchema = z.strictObject({
  name: z.string().trim().min(1).max(150),
  email: emailSchema,
  phoneE164: z
    .string()
    .regex(/^\+[1-9][0-9]{7,14}$/, {
      error: "Phone must be in international format, e.g. +919876543210",
    })
    .optional(),
  designation: z.string().trim().max(100).optional(),
  primaryDepartmentId: idSchema,
});

/**
 * The activation link is returned ONCE to the inviting admin (to share via email/WhatsApp).
 * The token inside it is single-use, expires, and only its hash is stored.
 */
export const inviteEmployeeResponseSchema = z.strictObject({
  employeeId: idSchema,
  userId: idSchema,
  activationUrl: z.url(),
  activationExpiresAt: instantSchema,
});

export const activateAccountRequestSchema = z.strictObject({
  token: z.string().min(32).max(128),
  password: newPasswordSchema,
});

export const deactivateEmployeeRequestSchema = z.strictObject({
  reason: z.string().trim().min(5).max(500),
});
