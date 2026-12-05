/**
 * Database harness for integration tests. Requires DATABASE_URL (a disposable database).
 * resetDatabase() drops the public schema and replays the committed migration files, so every test
 * file starts from exactly the schema that production migrations create.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { Client } from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../../../src/generated/prisma/client";

export const DATABASE_URL = process.env.DATABASE_URL ?? "";
if (!DATABASE_URL) throw new Error("DATABASE_URL must point at a disposable test database");

const MIGRATIONS = path.resolve(__dirname, "../../../../../prisma/migrations");

export async function resetDatabase(): Promise<void> {
  const c = new Client({ connectionString: DATABASE_URL });
  await c.connect();
  try {
    await c.query("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
    const dirs = readdirSync(MIGRATIONS, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort();
    for (const d of dirs)
      await c.query(readFileSync(path.join(MIGRATIONS, d, "migration.sql"), "utf8"));
  } finally {
    await c.end();
  }
}

export function newPrisma(): PrismaClient {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: DATABASE_URL }) });
}

/** Raw SQL helper for asserting database-level rules (triggers, FKs). */
export async function rawQuery(sql: string, params: unknown[] = []): Promise<void> {
  const c = new Client({ connectionString: DATABASE_URL });
  await c.connect();
  try {
    await c.query(sql, params);
  } finally {
    await c.end();
  }
}
