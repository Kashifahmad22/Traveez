import { Global, Module } from "@nestjs/common";
import { PrincipalService } from "../access/principal.service";
import { AuditService } from "../audit/audit.service";
import { AssignmentLookupService } from "../access/assignment-lookup.service";
import { AuthController } from "./auth.controller";
import { AuthService } from "./auth.service";
import { MeService } from "./me.service";
import { SessionService } from "./session.service";

@Global()
@Module({
  controllers: [AuthController],
  providers: [
    AuthService,
    SessionService,
    PrincipalService,
    MeService,
    AuditService,
    AssignmentLookupService,
  ],
  exports: [SessionService, PrincipalService, AuditService, MeService, AssignmentLookupService],
})
// eslint-disable-next-line @typescript-eslint/no-extraneous-class
export class AuthModule {}
