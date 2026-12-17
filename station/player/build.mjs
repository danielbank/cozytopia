// Bundles the engine (and its Standards) for the Station player; tone stays external.
import { build } from "esbuild";

await build({
  entryPoints: [new URL("./engine-entry.ts", import.meta.url).pathname],
  bundle: true,
  format: "esm",
  platform: "node",
  external: ["tone"],
  outfile: new URL("./dist/engine.mjs", import.meta.url).pathname,
  logLevel: "warning",
});
