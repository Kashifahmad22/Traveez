import path from "node:path";
import { defineConfig } from "prisma/config";

// Schema and migrations live at the repository root (prisma/), owned by the backend.
// DATABASE_URL / SHADOW_DATABASE_URL come from the environment; nothing is hard-coded.
export default defineConfig({
  schema: path.join(__dirname, "../../prisma/schema.prisma"),
  migrations: { path: path.join(__dirname, "../../prisma/migrations") },
  datasource: {
    url: process.env.DATABASE_URL ?? "",
    ...(process.env.SHADOW_DATABASE_URL
      ? { shadowDatabaseUrl: process.env.SHADOW_DATABASE_URL }
      : {}),
  },
});
