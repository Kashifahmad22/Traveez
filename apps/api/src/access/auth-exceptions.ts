import { ForbiddenException, UnauthorizedException } from "@nestjs/common";

export type AuthFailureCode = "UNAUTHENTICATED" | "SESSION_EXPIRED" | "TOTP_REQUIRED";

/** 401 carrying the contract's specific code. Detail text never says WHY a credential failed. */
export class AuthRequiredException extends UnauthorizedException {
  constructor(readonly code: AuthFailureCode = "UNAUTHENTICATED") {
    super("Unauthenticated");
    this.name = "AuthRequiredException";
  }
}

/** 403 for a missing or invalid CSRF token. */
export class CsrfRejectedException extends ForbiddenException {
  constructor() {
    super("CSRF token missing or invalid");
    this.name = "CsrfRejectedException";
  }
}
