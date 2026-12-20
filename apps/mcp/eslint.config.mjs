import { defineConfig, globalIgnores } from "eslint/config";
import base from "@cozytopia/config/eslint";

export default defineConfig([...base, globalIgnores([".next/**", "next-env.d.ts", "src/mcp/generated/**"])]);
