import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import cookieParser from "cookie-parser";
import helmet from "helmet";
import type { INestApplication, ModuleMetadata } from "@nestjs/common";
import { Logger } from "nestjs-pino";
import type { DestinationStream } from "pino";
import { AppModule } from "./app.module";
import { assertAllRoutesGuarded } from "./access/route-inventory";
import { type Env, loadEnv } from "./config/env";

export const GLOBAL_PREFIX = "api/v1";

export interface CreateAppOptions {
  /** Defaults to loadEnv(process.env). Tests pass an explicit object. */
  env?: Env;
  logStream?: DestinationStream;
  extraModules?: NonNullable<ModuleMetadata["imports"]>;
}

/**
 * Builds the Nest application used by main.ts and by tests. Refuses to return an app when any
 * controller route lacks a guard (EMPLOYEE_ACCESS §8).
 */
export async function createApp(options: CreateAppOptions = {}): Promise<INestApplication> {
  const env = options.env ?? loadEnv();
  const app = await NestFactory.create<NestExpressApplication>(
    AppModule.register({
      env,
      ...(options.logStream ? { logStream: options.logStream } : {}),
      ...(options.extraModules ? { extraModules: options.extraModules } : {}),
    }),
    { bufferLogs: true },
  );
  app.useLogger(app.get(Logger));
  // Security headers (CSP etc. via helmet) and no framework fingerprinting.
  app.disable("x-powered-by");
  app.use(helmet());
  // Signed cookies are not used: the session cookie is an opaque random token looked up by hash.
  app.use(cookieParser());
  // Body size cap: large JSON bodies are rejected before parsing.
  app.useBodyParser("json", { limit: "100kb" });
  app.setGlobalPrefix(GLOBAL_PREFIX);
  app.enableCors({ origin: env.APP_ORIGIN, credentials: true, exposedHeaders: ["x-request-id"] });

  await app.init();
  try {
    assertAllRoutesGuarded(app);
  } catch (error) {
    await app.close();
    throw error;
  }
  return app;
}
