// Checks the mod's release bundle, apps/mod/plugin/player/, in CI:
//
//   node apps/mod/check-bundle.mjs                   every change
//   node apps/mod/check-bundle.mjs --release <base>  a change to anything the plugin ships
//
// Every change: each package shipped under apps/mod/plugin/player/node_modules is
// byte for byte what `pnpm install` installs at pnpm-lock.yaml's version and
// integrity, and provenance.json says so. This never goes stale: the bundle is
// frozen per release, but the packages are only ever the npm registry's.
//
// --release: the bundle is exactly what `node apps/mod/release.mjs` builds from
// this commit's source, and the plugin's version moved on from <base>'s (a
// player of an older version is replaced by it). Run on a clean tree.

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { installedPackages, listFiles, lockedIntegrity, sha256 } from "./vendored.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "../..");
const bundle = join(repo, "apps/mod/plugin/player");
const problems = [];

/** Stops the check with a plain message, in the same shape as its other problems. */
function fail(problem) {
  console.error(`apps/mod/plugin/player:\n- ${problem}`);
  process.exit(1);
}

const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);

/** Parses text named by `source`, stopping the check if it isn't JSON or `valid` rejects it. */
function parseJson(source, text, valid, expected) {
  let value;
  try {
    value = JSON.parse(text);
  } catch (error) {
    fail(`${source} isn't valid JSON: ${error.message}`);
  }
  if (!valid(value)) fail(`${source} doesn't have ${expected}`);
  return value;
}

const provenance = parseJson(
  "apps/mod/plugin/player/provenance.json",
  readFileSync(join(bundle, "provenance.json"), "utf8"),
  (p) =>
    isObject(p) &&
    Object.values(p).every(
      (e) =>
        isObject(e) &&
        typeof e.version === "string" &&
        typeof e.integrity === "string" &&
        isObject(e.files) &&
        Object.values(e.files).every((h) => typeof h === "string"),
    ),
  "a { version, integrity, files: { path: sha256 } } entry for every package",
);
const installedAll = installedPackages(here);
const integrityOf = lockedIntegrity(repo);
const shipped = readdirSync(join(bundle, "node_modules")).filter((n) => !n.startsWith("."));
for (const name of shipped) if (!provenance[name]) problems.push(`${name} is shipped but missing from provenance.json`);

for (const [name, { version, integrity, files }] of Object.entries(provenance)) {
  const pkg = installedAll[name];
  if (!pkg) {
    problems.push(`${name} is in provenance.json but isn't node-web-audio-api or one of its dependencies in node_modules`);
    continue;
  }
  const locked = integrityOf(name, pkg.version);
  if (pkg.version !== version || locked !== integrity) {
    problems.push(`${name}: provenance.json has ${version} ${integrity}, pnpm-lock.yaml has ${pkg.version} ${locked}`);
  }
  const installed = pkg.dir;
  const ours = join(bundle, "node_modules", name);
  const listed = Object.keys(files).sort();
  const present = new Set(listFiles(ours));
  for (const f of present) if (!(f in files)) problems.push(`${name}/${f} is shipped but not in provenance.json`);
  for (const f of listed) {
    if (!present.has(f)) problems.push(`${name}/${f} is in provenance.json but not shipped`);
    else if (sha256(join(ours, f)) !== files[f]) problems.push(`${name}/${f} doesn't match its sha256 in provenance.json`);
    if (!existsSync(join(installed, f))) problems.push(`${name}/${f} isn't in the installed ${name}@${pkg.version}`);
    else if (sha256(join(installed, f)) !== files[f]) problems.push(`${name}/${f} differs from the installed ${name}@${pkg.version}`);
  }
}

const releaseAt = process.argv.indexOf("--release");
if (releaseAt !== -1) {
  const base = process.argv[releaseAt + 1];
  if (!base) throw new Error("--release needs the base ref to compare the plugin's version with");
  const git = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8" });
  execFileSync(process.execPath, [join(here, "release.mjs")], { cwd: repo, stdio: "inherit" });
  const drift = git("status", "--porcelain", "--", "apps/mod/plugin/player").trim();
  if (drift) problems.push(`apps/mod/plugin/player/ isn't what apps/mod/release.mjs builds from this commit:\n${drift}`);
  const plugin = "apps/mod/plugin/.claude-plugin/plugin.json";
  const hasVersion = (p) => isObject(p) && typeof p.version === "string";
  const { version: now } = parseJson(plugin, readFileSync(join(repo, plugin), "utf8"), hasVersion, "a version");
  const { version: before } = parseJson(`${base}:${plugin}`, git("show", `${base}:${plugin}`), hasVersion, "a version");
  if (now === before) problems.push(`the plugin changed but ${plugin} is still ${now}; bump it with the release`);
}

if (problems.length) {
  console.error(`apps/mod/plugin/player:\n- ${problems.join("\n- ")}`);
  process.exit(1);
}
console.log(
  `apps/mod/plugin/player: ${Object.keys(provenance).join(", ")} match pnpm-lock.yaml${releaseAt !== -1 ? "; the bundle matches its source" : ""}`,
);
