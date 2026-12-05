import { Inject, Injectable, type OnModuleDestroy } from "@nestjs/common";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client";
import { ENV } from "../config/env.token";
import type { Env } from "../config/env";

/**
 * Prisma Client over the official node-postgres driver adapter (no Rust query engine at runtime).
 * Connects lazily on first query, so apps without database access (unit tests) still boot.
 */
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleDestroy {
  constructor(@Inject(ENV) env: Env) {
    super({ adapter: new PrismaPg({ connectionString: env.DATABASE_URL }) });
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}

/** Transaction client type, for services that take an optional transaction. */
export type Tx = Parameters<Parameters<PrismaService["$transaction"]>[0]>[0];
