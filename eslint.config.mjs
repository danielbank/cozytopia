import { defineConfig, globalIgnores } from "eslint/config";
import base from "@cozytopia/config/eslint";

const eslintConfig = defineConfig([
  ...base,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Each workspace in apps/ and packages/ is linted with its own config.
    "apps/**",
    "packages/**",
  ]),
]);

export default eslintConfig;
