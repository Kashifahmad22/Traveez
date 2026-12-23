import {
  type ArgumentsHost,
  BadRequestException,
  Catch,
  type ExceptionFilter,
  ForbiddenException,
  Logger,
  NotFoundException,
  PayloadTooLargeException,
  UnauthorizedException,
} from "@nestjs/common";
import type { Request, Response } from "express";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  type FieldError,
  NOT_FOUND_DETAIL,
  type Problem,
  problemSchema,
  zodIssuesToFieldErrors,
} from "@ghar/contracts";
import { AuthRequiredException } from "../access/auth-exceptions";
import {
  BusinessRuleException,
  DuplicateRecordException,
  IdempotencyConflictException,
  InvalidInputException,
  PermissionDeniedException,
  TooManyRequestsException,
  VersionConflictException,
} from "../access/exceptions";

type ProblemExtra = Partial<
  Pick<
    Problem,
    | "detail"
    | "fieldErrors"
    | "requiredPermission"
    | "retryAfterSeconds"
    | "currentRevision"
    | "existingId"
  >
>;

const PROBLEM_CONTENT_TYPE = "application/problem+json; charset=utf-8";

/** pino-http attaches the request id as `req.id`. */
type RequestWithId = Request & { id?: string | number };

/**
 * Global filter. Every error response is RFC 9457 `application/problem+json` matching `problemSchema`.
 * Unexpected errors become a generic 500: no message, no stack, no class name reaches the client.
 */
@Catch()
export class ProblemFilter implements ExceptionFilter {
  private readonly logger = new Logger("ProblemFilter");

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const req = ctx.getRequest<RequestWithId>();
    const res = ctx.getResponse<Response>();
    const correlationId = req.id !== undefined ? String(req.id) : randomUUID();

    const problem = this.toProblem(exception, correlationId);
    if (problem.status >= 500) {
      this.logger.error(`Unhandled error (correlationId=${correlationId})`, stackOf(exception));
    }

    // Validate our own output. A mismatch is a programming error: log it and send a safe generic 500
    // instead of throwing inside the error handler.
    const parsed = problemSchema.safeParse(problem);
    if (!parsed.success) {
      this.logger.error(`Invalid problem body generated (correlationId=${correlationId})`);
    }
    const body: Problem = parsed.success
      ? parsed.data
      : this.build(500, "INTERNAL_ERROR", "Internal server error", correlationId);
    res.status(body.status);
    if (body.retryAfterSeconds !== undefined)
      res.setHeader("Retry-After", String(body.retryAfterSeconds));
    res.setHeader("Content-Type", PROBLEM_CONTENT_TYPE);
    res.end(JSON.stringify(body));
  }

  private toProblem(exception: unknown, correlationId: string): Problem {
    if (exception instanceof z.ZodError) {
      return this.build(400, "VALIDATION_FAILED", "Validation failed", correlationId, {
        fieldErrors: this.nonEmpty(zodIssuesToFieldErrors(exception)),
      });
    }
    if (exception instanceof InvalidInputException) {
      return this.build(400, "VALIDATION_FAILED", "Validation failed", correlationId, {
        fieldErrors: this.nonEmpty(exception.fieldErrors),
      });
    }
    if (exception instanceof DuplicateRecordException) {
      return this.build(409, "DUPLICATE_RECORD", "Duplicate record", correlationId, {
        fieldErrors: this.nonEmpty(exception.fieldErrors),
        ...(exception.existingId !== undefined ? { existingId: exception.existingId } : {}),
      });
    }
    if (exception instanceof BusinessRuleException) {
      return this.build(422, "BUSINESS_RULE_VIOLATION", "Business rule violation", correlationId, {
        fieldErrors: this.nonEmpty(exception.fieldErrors),
      });
    }
    if (exception instanceof IdempotencyConflictException) {
      return this.build(409, "IDEMPOTENCY_CONFLICT", "Idempotency conflict", correlationId);
    }
    if (exception instanceof VersionConflictException) {
      return this.build(409, "VERSION_CONFLICT", "Version conflict", correlationId, {
        currentRevision: exception.currentRevision,
      });
    }
    if (exception instanceof AuthRequiredException) {
      return this.build(401, exception.code, "Unauthenticated", correlationId);
    }
    if (exception instanceof PermissionDeniedException) {
      return this.build(403, "FORBIDDEN", "Forbidden", correlationId, {
        requiredPermission: exception.requiredPermission,
      });
    }
    if (exception instanceof ForbiddenException) {
      return this.build(403, "FORBIDDEN", "Forbidden", correlationId);
    }
    if (exception instanceof UnauthorizedException) {
      return this.build(401, "UNAUTHENTICATED", "Unauthenticated", correlationId);
    }
    if (exception instanceof NotFoundException) {
      return this.build(404, "NOT_FOUND", "Not found", correlationId, { detail: NOT_FOUND_DETAIL });
    }
    if (exception instanceof TooManyRequestsException) {
      return this.build(429, "RATE_LIMITED", "Too many requests", correlationId, {
        retryAfterSeconds: exception.retryAfterSeconds,
      });
    }
    if (isUnparseableBody(exception) || exception instanceof BadRequestException) {
      const malformed = isUnparseableBody(exception);
      const fieldErrors: FieldError[] = [
        {
          path: "",
          code: malformed ? "malformed_request" : "bad_request",
          message: malformed ? "Request body could not be parsed as JSON" : "Invalid request",
        },
      ];
      return this.build(400, "VALIDATION_FAILED", "Validation failed", correlationId, {
        fieldErrors,
      });
    }
    if (exception instanceof PayloadTooLargeException || isBodyTooLarge(exception)) {
      return this.build(400, "VALIDATION_FAILED", "Validation failed", correlationId, {
        fieldErrors: [{ path: "", code: "too_large", message: "Request body is too large" }],
      });
    }
    return this.build(500, "INTERNAL_ERROR", "Internal server error", correlationId);
  }

  private build(
    status: number,
    code: Problem["code"],
    title: string,
    correlationId: string,
    extra: ProblemExtra = {},
  ): Problem {
    return { type: "about:blank", title, status, code, correlationId, ...extra } as Problem;
  }

  private nonEmpty(errors: FieldError[]): FieldError[] {
    return errors.length > 0 ? errors : [{ path: "", code: "invalid", message: "Invalid request" }];
  }
}

/**
 * Malformed JSON bodies are client errors. Nest 11 (Express 5) wraps body-parser failures in a
 * BadRequestException; a raw body-parser error (type "entity.parse.failed") is handled the same way.
 */
function isUnparseableBody(exception: unknown): boolean {
  if (exception instanceof BadRequestException) {
    const cause = (exception as { cause?: unknown }).cause;
    if (cause instanceof SyntaxError) return true;
    const response = exception.getResponse();
    if (
      typeof response === "object" &&
      response !== null &&
      /JSON/i.test(String((response as { message?: unknown }).message))
    ) {
      return true;
    }
    return false;
  }
  return (
    typeof exception === "object" &&
    exception !== null &&
    (exception as { type?: unknown }).type === "entity.parse.failed"
  );
}

function stackOf(exception: unknown): string {
  return exception instanceof Error ? (exception.stack ?? exception.name) : "non-error exception";
}

/** body-parser's own error for bodies over the configured limit (type "entity.too.large", status 413). */
function isBodyTooLarge(exception: unknown): boolean {
  return (
    typeof exception === "object" &&
    exception !== null &&
    ((exception as { type?: unknown }).type === "entity.too.large" ||
      (exception as { status?: unknown }).status === 413)
  );
}
