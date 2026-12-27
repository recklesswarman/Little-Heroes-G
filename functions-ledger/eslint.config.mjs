import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";

export default [
  {
    ignores: [
      "lib/**",
      "eslint.config.*",
      // Copies of website files, linted where they come from (scripts/sync-ledger-core.mjs).
      "src/webRules/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      globals: {
        ...globals.es2021,
        ...globals.node,
      },
      sourceType: "module",
    },
    rules: {
      "quotes": ["error", "double"],
      "@typescript-eslint/no-explicit-any": "off",
    },
  },
  {
    files: ["test/**/*.js"],
    rules: {
      "@typescript-eslint/no-require-imports": "off",
    },
  },
];
