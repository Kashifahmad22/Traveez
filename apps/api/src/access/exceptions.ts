import { ForbiddenException, HttpException, HttpStatus } from "@nestjs/common";
import type { PermissionKey } from "@ghar/contracts";

/**
 * 403 that names the missing module/action. Safe to expose: it reveals no record data
 * (EMPLOYEE_ACCESS §8). Out-of-scope record access must use NotFoundException instead.
 */
export class PermissionDeniedException extends ForbiddenException {
  constructor(readonly requiredPermission: PermissionKey) {
    super("Forbidden");
    this.name = "PermissionDeniedException";
  }
}

/** 429 with a Retry-After hint (login throttling). */
export class TooManyRequestsException extends HttpException {
  constructor(readonly retryAfterSeconds: number) {
    super("Too many requests", HttpStatus.TOO_MANY_REQUESTS);
    this.name = "TooManyRequestsException";
  }
}
