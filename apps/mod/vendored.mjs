// What release.mjs and check-bundle.mjs both need to fingerprint the packages
// the mod ships under apps/mod/plugin/player/node_modules.

import { createHash } from "node:crypto";
import { readdirSync, readFileSync, realpathSync } from "node:fs";
import { join, relative } from "node:path";
import { parseAllDocuments } from "yaml";

/** Every file under dir, as sorted paths relative to it with "/" separators. */
export function listFiles(dir) {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => relative(dir, join(e.parentPath, e.name)).split("\\").join("/"))
    .sort();
}

export const sha256 = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");

const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));

/**
 * The packages the mod ships, as pnpm installed them for the workspace at
 * `workspace` (apps/mod, which declares them): node-web-audio-api and
 * each of its dependencies, by name, with the real directory (pnpm links
 * node_modules into its store, and puts a package's dependencies beside it
 * there) and the installed version.
 */
export function installedPackages(workspace) {
  const nwaa = realpathSync(join(workspace, "node_modules/node-web-audio-api"));
  const deps = Object.keys(readJson(join(nwaa, "package.json")).dependencies ?? {});
  const dirs = { "node-web-audio-api": nwaa };
  for (const dep of deps) dirs[dep] = realpathSync(join(nwaa, "..", dep));
  return Object.fromEntries(
    Object.entries(dirs).map(([name, dir]) => [name, { dir, version: readJson(join(dir, "package.json")).version }]),
  );
}

/**
 * The integrity pnpm-lock.yaml holds for name@version, or undefined. pnpm 12
 * writes the lockfile as more than one YAML document (its own install first,
 * then the project's), so every document is searched.
 */
export function lockedIntegrity(repo) {
  const docs = parseAllDocuments(readFileSync(join(repo, "pnpm-lock.yaml"), "utf8"));
  if (!Array.isArray(docs)) throw new Error("pnpm-lock.yaml isn't YAML");
  const locks = docs.map((d) => {
    if (d.errors.length) throw new Error(`pnpm-lock.yaml: ${d.errors[0].message}`);
    return d.toJS();
  });
  return (name, version) => locks.map((l) => l?.packages?.[`${name}@${version}`]?.resolution?.integrity).find(Boolean);
}
