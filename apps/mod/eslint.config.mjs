import { defineConfig, globalIgnores } from "eslint/config";
import base from "@cozytopia/config/eslint";

export default defineConfig([
  ...base,
  globalIgnores([
    // The engine bundle player/build.mjs writes.
    "player/dist/**",
    // The plugin is checked with its own tsconfig against Claude Code's
    // generated mod types, and its player/ is the release bundle.
    "plugin/**",
  ]),
]);
