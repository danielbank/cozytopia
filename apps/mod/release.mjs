// Makes apps/mod/plugin self-contained for a release of the `cozytopia` plugin:
//
//   node apps/mod/release.mjs
//
// apps/mod/plugin/player/ gets
//   player.mjs    one bundle: the player, its Vibes, the engine, the Standards and tone
//   launch.mjs    the launcher, as is
//   node_modules/ node-web-audio-api's JS and its two macOS binaries, with its
//                 two small dependencies (it starts its AudioWorklet from a
//                 file, so it ships as a package, not inside the bundle)
//
// The mod runs this copy when it isn't inside a checkout of this repo with
// node_modules installed. Commit apps/mod/plugin/player/ only when a release is
// cut, together with the version bump in apps/mod/plugin/.claude-plugin/plugin.json.
// A change to the hooks, the Jam's surface or the types is a release too:
// installs keep the version they have until it moves on.

import { build } from "esbuild";
import { cpSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { installedPackages, listFiles, lockedIntegrity, sha256 } from "./vendored.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "../..");
const out = join(repo, "apps/mod/plugin/player");
const installed = installedPackages(here);

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

// The engine first (player.mjs imports ./dist/engine.mjs), then the player
// with everything but the native audio package inlined. The dynamic imports
// stay lazy in the bundle, so the shims still run before tone loads.
await import("./player/build.mjs");
await build({
  entryPoints: [join(here, "player/player.mjs")],
  bundle: true,
  format: "esm",
  platform: "node",
  target: "node22",
  external: ["node-web-audio-api", "node-web-audio-api/*"],
  // For any CommonJS inside tone's dependencies that asks for require.
  banner: { js: 'import { createRequire as __cozyRequire } from "node:module"; const require = __cozyRequire(import.meta.url);' },
  legalComments: "eof",
  outfile: join(out, "player.mjs"),
  logLevel: "warning",
});
cpSync(join(here, "player/launch.mjs"), join(out, "launch.mjs"));

// node-web-audio-api: its JS, its licence and the macOS binaries only.
const nwaa = installed["node-web-audio-api"].dir;
const nwaaOut = join(out, "node_modules/node-web-audio-api");
for (const f of [
  "package.json",
  "LICENSE",
  "index.js",
  "polyfill.js",
  "load-native.js",
  "js",
  "node-web-audio-api.darwin-arm64.node",
  "node-web-audio-api.darwin-x64.node",
]) {
  cpSync(join(nwaa, f), join(nwaaOut, f), { recursive: true });
}
const deps = Object.keys(installed).filter((name) => name !== "node-web-audio-api");
for (const dep of deps) {
  const from = installed[dep].dir;
  const own = JSON.parse(readFileSync(join(from, "package.json"), "utf8")).dependencies ?? {};
  if (Object.keys(own).length) throw new Error(`${dep} has dependencies of its own; ship them too`);
  cpSync(from, join(out, "node_modules", dep), { recursive: true });
}

// provenance.json: each shipped package's version and pnpm-lock.yaml integrity,
// and the sha256 of every file shipped from it. apps/mod/check-bundle.mjs holds
// these against what `pnpm install` installs, so the binaries are provably the
// npm registry's.
const integrityOf = lockedIntegrity(repo);
const provenance = {};
for (const [name, { version }] of Object.entries(installed)) {
  const integrity = integrityOf(name, version);
  if (!integrity) throw new Error(`${name}@${version} isn't in pnpm-lock.yaml with an integrity hash`);
  const dir = join(out, "node_modules", name);
  const files = {};
  for (const f of listFiles(dir)) files[f] = sha256(join(dir, f));
  provenance[name] = { version, integrity, files };
}
writeFileSync(join(out, "provenance.json"), `${JSON.stringify(provenance, null, 2)}\n`);

const mb = (f) => (statSync(f).size / 1e6).toFixed(1);
console.log(
  `apps/mod/plugin/player: player.mjs ${mb(join(out, "player.mjs"))} MB, node-web-audio-api (darwin-arm64, darwin-x64), ${deps.join(", ")}`,
);
