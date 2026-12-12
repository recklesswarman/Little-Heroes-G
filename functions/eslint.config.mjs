import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";

export default [
  {
    ignores: [
      "lib/**",
      // Generated copy of shared/storyEngine (scripts/sync-story-engine.mjs); edit the source there.
      "src/storyEngine/**",
      // Generated copy of shared/petPersonas.js (scripts/sync-pet-personas.mjs); edit the source there.
      "src/petPersonas.js",
      "eslint.config.*",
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
];
