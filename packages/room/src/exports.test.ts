import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { expect, it } from "vitest";

// package.json's "./*" export maps to .ts files only (bundlers take the first
// target of a fallback list), so each .tsx module needs an export of its own.
it("exports every .tsx module by name", () => {
  const src = join(import.meta.dirname);
  const pkg = JSON.parse(readFileSync(join(src, "..", "package.json"), "utf8")) as { exports: Record<string, string> };
  const tsx = readdirSync(src, { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".tsx"))
    .map((f) => relative(src, join(src, f)).split("\\").join("/").slice(0, -4));
  for (const m of tsx) expect(pkg.exports[`./${m}`], m).toBe(`./src/${m}.tsx`);
});
