import { defineConfig } from "vitest/config";
import swc from "unplugin-swc";

// Database-backed integration tests (pnpm test:db). Requires DATABASE_URL pointing at a disposable
// PostgreSQL 16 database with all migrations applied. Standalone config on purpose: mergeConfig would
// concatenate the unit config's `exclude: ["test/db/**"]` and silently skip every test here.
export default defineConfig({
  plugins: [
    swc.vite({
      jsc: {
        target: "es2022",
        parser: { syntax: "typescript", decorators: true },
        transform: { legacyDecorator: true, decoratorMetadata: true },
      },
    }),
  ],
  test: {
    environment: "node",
    include: ["test/db/**/*.db.spec.ts", "test/authz/**/*.authz.spec.ts"],
    fileParallelism: false,
    testTimeout: 30_000,
  },
});
