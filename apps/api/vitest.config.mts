import { defineConfig } from "vitest/config";
import swc from "unplugin-swc";

// SWC emits decorator metadata, which NestJS needs for constructor injection. Vitest's default
// esbuild transform does not emit it.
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
    include: ["test/**/*.spec.ts"],
    // Database-backed tests run separately (pnpm test:db) against a real PostgreSQL.
    exclude: ["test/db/**", "test/authz/**", "**/node_modules/**"],
    testTimeout: 20_000,
  },
});
