import { defineConfig, globalIgnores } from "eslint/config";
import base from "@cozytopia/config/eslint";

export default defineConfig([
  ...base,
  // The engine bundle player/build.mjs writes.
  globalIgnores(["player/dist/**"]),
]);
