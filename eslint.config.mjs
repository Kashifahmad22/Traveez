// Root ESLint flat config. App-specific rules (React, NestJS, module boundaries)
// are added by BE-001 / FE-001 in their own eslint.config.mjs files.
import js from "@eslint/js";
import tseslint from "typescript-eslint";
import globals from "globals";

export default tseslint.config(
  {
    ignores: [
      "**/dist/**",
      "**/coverage/**",
      "**/node_modules/**",
      "**/.turbo/**",
      "**/generated/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.strict,
  {
    languageOptions: {
      globals: { ...globals.node },
    },
    rules: {
      // Money safety: forbid parseFloat/toFixed on money paths; packages/money provides safe helpers.
      "no-restricted-globals": [
        "error",
        { name: "parseFloat", message: "Use packages/money helpers; no floats in money paths." },
      ],
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/consistent-type-imports": "error",
    },
  },
  {
    // ORC-005 (D-054): money, pricing and tax code is integer-only. No Math.* rounding, no
    // fractional literals, no parseFloat: use bigint and the packages/money helpers.
    files: [
      "packages/money/src/**/*.ts",
      "apps/api/src/pricing/**/*.ts",
      "apps/api/src/pricing-data/**/*.ts",
    ],
    ignores: ["**/*.test.ts"],
    rules: {
      "no-restricted-properties": [
        "error",
        { object: "Math", message: "No floating-point maths in money paths; use bigint helpers." },
        { object: "Number", property: "parseFloat", message: "No floats in money paths." },
      ],
      "no-restricted-syntax": [
        "error",
        {
          selector: "Literal[raw=/^[0-9_]*\\.[0-9]/]",
          message: "No fractional number literals in money paths; use bps or minor units.",
        },
      ],
    },
  },
);
