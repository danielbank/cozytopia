import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    globals: false,
    include: ["src/**/*.test.ts", "evals/**/*.test.ts"],
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
      // The real one throws outside Next's server bundles (see the stub).
      "server-only": path.resolve(__dirname, "../../packages/server/server-only.stub.ts"),
    },
  },
});
