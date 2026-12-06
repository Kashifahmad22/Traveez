import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
} from "@nestjs/common";
import type { FieldError, PermissionKey, SensitivePermission } from "@ghar/contracts";

/**
 * 403 that names the missing module/action. Safe to expose: it reveals no record data
 * (EMPLOYEE_ACCESS §8). Out-of-scope record access must use NotFoundException instead.
 */
export class PermissionDeniedException extends ForbiddenException {
  constructor(readonly requiredPermission: PermissionKey | SensitivePermission) {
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

/** 400 VALIDATION_FAILED with explicit field errors (business validation, e.g. invalid TOTP code). */
export class InvalidInputException extends BadRequestException {
  constructor(readonly fieldErrors: FieldError[]) {
    super("Validation failed");
    this.name = "InvalidInputException";
  }
}

/** 409 VERSION_CONFLICT for optimistic concurrency (e.g. expectedPermissionsVersion). */
export class VersionConflictException extends ConflictException {
  constructor(readonly currentRevision: string) {
    super("Version conflict");
    this.name = "VersionConflictException";
  }
}
