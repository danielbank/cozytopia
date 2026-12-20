// Copies KaTeX's stylesheet and woff2 fonts into public/katex/, so Stickies
// (and the Embedded Room, which may load only from our origin) draw math
// without a CDN. Runs before `pnpm run dev` and `pnpm run build`.
import { cpSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const from = path.join(root, "node_modules/katex/dist");
const to = path.join(root, "public/katex");

rmSync(to, { recursive: true, force: true });
mkdirSync(path.join(to, "fonts"), { recursive: true });
cpSync(path.join(from, "katex.min.css"), path.join(to, "katex.min.css"));
for (const f of readdirSync(path.join(from, "fonts"))) {
  if (f.endsWith(".woff2")) cpSync(path.join(from, "fonts", f), path.join(to, "fonts", f));
}
