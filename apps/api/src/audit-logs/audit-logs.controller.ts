import {
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Query,
} from "@nestjs/common";
import { type AuditEvent, auditQuerySchema } from "@ghar/contracts";
import type { z } from "zod";
import { OwnerOnly } from "../access/decorators";
import type { RequestAuth } from "../access/principal.service";
import { Auth } from "../access/request-auth.decorator";
import { ZodPipe } from "../common/zod.pipe";
import { AuditLogsService } from "./audit-logs.service";

/** Malformed ids are treated exactly like unknown ids (404), never as a validation hint. */
const uuid = new ParseUUIDPipe({ version: "7", exceptionFactory: () => new NotFoundException() });

/** Owner-only, read-only. Deliberately no POST/PUT/PATCH/DELETE: the audit trail is append-only. */
@Controller("audit-logs")
export class AuditLogsController {
  constructor(@Inject(AuditLogsService) private readonly audit: AuditLogsService) {}

  @Get()
  @OwnerOnly()
  list(
    @Auth() a: RequestAuth,
    @Query(ZodPipe(auditQuerySchema)) query: z.output<typeof auditQuerySchema>,
  ) {
    return this.audit.list(a.principal, query);
  }

  @Get(":id")
  @OwnerOnly()
  get(@Auth() a: RequestAuth, @Param("id", uuid) id: string): Promise<AuditEvent> {
    return this.audit.get(a.principal, id);
  }
}
