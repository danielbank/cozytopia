// What release.mjs and check-bundle.mjs both need to fingerprint the packages
// the mod ships under station/mod/player/node_modules.

import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

/** Every file under dir, as sorted paths relative to it with "/" separators. */
export function listFiles(dir) {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => relative(dir, join(e.parentPath, e.name)).split("\\").join("/"))
    .sort();
}

export const sha256 = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");
