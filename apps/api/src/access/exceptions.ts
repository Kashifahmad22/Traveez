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

/**
 * 409 DUPLICATE_RECORD (D-062): a unique business key (a customer phone number) is taken.
 * `existingId` only when the caller may view the existing record; otherwise it is omitted.
 */
export class DuplicateRecordException extends ConflictException {
  constructor(
    readonly fieldErrors: FieldError[],
    readonly existingId?: string,
  ) {
    super("Duplicate record");
    this.name = "DuplicateRecordException";
  }
}

/** 409 IDEMPOTENCY_CONFLICT: an idempotency key was reused with a different request body (FIN-008, D-091). */
export class IdempotencyConflictException extends ConflictException {
  constructor() {
    super("Idempotency conflict");
    this.name = "IdempotencyConflictException";
  }
}

/** 422 BUSINESS_RULE_VIOLATION: well-formed request that the current state does not allow. */
export class BusinessRuleException extends HttpException {
  constructor(readonly fieldErrors: FieldError[]) {
    super("Business rule violation", HttpStatus.UNPROCESSABLE_ENTITY);
    this.name = "BusinessRuleException";
  }
}
