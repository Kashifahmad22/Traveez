import { describe, expect, it } from "vitest";
import {
  activateAccountRequestSchema,
  changePasswordRequestSchema,
  inviteEmployeeRequestSchema,
  loginRequestSchema,
  loginResponseSchema,
  newPasswordSchema,
  totpCodeSchema,
  totpEnrollmentStartResponseSchema,
} from "./auth.js";

describe("auth contracts", () => {
  it("normalises login email and caps password length", () => {
    expect(loginRequestSchema.parse({ email: "Owner@GharBeyond.in", password: "x" }).email).toBe(
      "owner@gharbeyond.in",
    );
    expect(
      loginRequestSchema.safeParse({ email: "a@b.in", password: "x".repeat(129) }).success,
    ).toBe(false);
    expect(
      loginRequestSchema.safeParse({ email: "a@b.in", password: "x", remember: true }).success,
    ).toBe(false);
  });

  it("enforces the password policy", () => {
    expect(newPasswordSchema.safeParse("short").success).toBe(false);
    expect(newPasswordSchema.safeParse("aaaaaaaaaaaaaaaa").success).toBe(false);
    expect(newPasswordSchema.safeParse(" leading-space-pass").success).toBe(false);
    expect(newPasswordSchema.safeParse("correct horse battery").success).toBe(true);
    expect(
      changePasswordRequestSchema.safeParse({
        currentPassword: "same password 1",
        newPassword: "same password 1",
      }).success,
    ).toBe(false);
  });

  it("accepts only 6-digit TOTP codes", () => {
    expect(totpCodeSchema.safeParse("123456").success).toBe(true);
    for (const bad of ["12345", "1234567", "12345a", " 123456", 123456]) {
      expect(totpCodeSchema.safeParse(bad).success, String(bad)).toBe(false);
    }
  });

  it("login response never carries tokens", () => {
    expect(loginResponseSchema.safeParse({ status: "TOTP_REQUIRED" }).success).toBe(true);
    expect(
      loginResponseSchema.safeParse({ status: "TOTP_REQUIRED", sessionToken: "abc" }).success,
    ).toBe(false);
    expect(loginResponseSchema.safeParse({ status: "LOGGED_IN" }).success).toBe(false);
  });

  it("enrollment secret is a 160-bit base32 string and an otpauth URL", () => {
    expect(
      totpEnrollmentStartResponseSchema.safeParse({
        otpauthUrl: "otpauth://totp/Ghar%20Beyond:owner?secret=X",
        secretBase32: "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP",
        expiresAt: "2026-12-06T10:10:00Z",
      }).success,
    ).toBe(true);
  });

  it("invites require a department and a valid phone format", () => {
    const base = {
      name: "Riya",
      email: "riya@example.com",
      primaryDepartmentId: "0193a9f2-6c1e-7b3a-9f00-000000000001",
    };
    expect(inviteEmployeeRequestSchema.safeParse(base).success).toBe(true);
    expect(
      inviteEmployeeRequestSchema.safeParse({ ...base, phoneE164: "9876543210" }).success,
    ).toBe(false);
    expect(
      inviteEmployeeRequestSchema.safeParse({ ...base, primaryDepartmentId: undefined }).success,
    ).toBe(false);
  });

  it("activation requires a strong password and a token", () => {
    expect(
      activateAccountRequestSchema.safeParse({ token: "t".repeat(43), password: "weak" }).success,
    ).toBe(false);
    expect(
      activateAccountRequestSchema.safeParse({
        token: "t".repeat(43),
        password: "a much better passphrase",
      }).success,
    ).toBe(true);
  });
});
