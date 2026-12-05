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
);
