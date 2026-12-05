import { type DynamicModule, Module, type ModuleMetadata } from "@nestjs/common";
import { APP_FILTER, APP_GUARD } from "@nestjs/core";
import { DiscoveryModule } from "@nestjs/core";
import { LoggerModule } from "nestjs-pino";
import type { Env } from "./config/env";
import { PlaceholderAuthGuard } from "./access/placeholder-auth.guard";
import { RouteInventory } from "./access/route-inventory";
import { ProblemFilter } from "./common/problem.filter";
import { buildPinoHttpOptions } from "./logging/logger.config";
import { HealthModule } from "./health/health.module";
import type { DestinationStream } from "pino";

export interface AppModuleOptions {
  env: Env;
  logStream?: DestinationStream;
  /** Test-only feature modules (e.g. a controller with deliberately unguarded routes). */
  extraModules?: NonNullable<ModuleMetadata["imports"]>;
}

@Module({})
// eslint-disable-next-line @typescript-eslint/no-extraneous-class
export class AppModule {
  static register(options: AppModuleOptions): DynamicModule {
    return {
      module: AppModule,
      imports: [
        LoggerModule.forRoot({
          pinoHttp: buildPinoHttpOptions({
            env: options.env,
            ...(options.logStream ? { logStream: options.logStream } : {}),
          }),
        }),
        DiscoveryModule,
        HealthModule,
        ...(options.extraModules ?? []),
        // TODO(BE-002): DatabaseModule + PrismaService go here. Blocked: the Prisma engine cannot run in
        // this environment yet, so no Prisma dependency is installed in BE-001.
      ],
      providers: [
        // PLACEHOLDER: replaced by the real AuthGuard in ORC-003 (c/d). Deny by default.
        { provide: APP_GUARD, useClass: PlaceholderAuthGuard },
        { provide: APP_FILTER, useClass: ProblemFilter },
        RouteInventory,
      ],
    };
  }
}
