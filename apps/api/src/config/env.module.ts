import { type DynamicModule, Global, Module } from "@nestjs/common";
import type { Env } from "./env";
import { ENV } from "./env.token";

/** Provides the validated Env object to every module via the ENV token. */
@Global()
@Module({})
// eslint-disable-next-line @typescript-eslint/no-extraneous-class
export class EnvModule {
  static forRoot(env: Env): DynamicModule {
    return { module: EnvModule, providers: [{ provide: ENV, useValue: env }], exports: [ENV] };
  }
}
