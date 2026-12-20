/**
 * Model eval: which models write valid Cozytopia programs, and how fast.
 * The cases and scoring live in evals/ (shared with `npm run eval`, which
 * gates the current model against a baseline); this compares models.
 *
 * Sends the app's own system prompts (built from the room library and the
 * rooms on disk) and requests shaped like CozytopiaClient's, streams each answer,
 * and scores it with the app's parser: new rooms must parse to a `Room` root
 * with no unresolved refs and no validation errors; Patches must do the same
 * once merged into their base, and must (or must not) switch place.
 *
 *   set -a; source .env; set +a
 *   pnpm exec vite-node --config vitest.config.ts scripts/model-eval.ts -- \
 *     --models google/gemini-3.7-flash,anthropic/claude-haiku-5.5 --runs 1 --out /tmp/eval
 *
 * Options: --models (comma list), --runs (per case), --only (case id prefix),
 * --rescore <results.jsonl> (re-score saved outputs with the current checks),
 * --concurrency (per model, default 3), --out (directory for results.jsonl and
 * outputs), --reasoning (low|minimal|none: sent as reasoning_effort; default:
 * whatever the route sends, i.e. nothing). Reads OPENAI_BASE_URL and
 * AI_GATEWAY_ROOM_API_KEY (or OPENAI_API_KEY) from the environment.
 */

import { createHash } from "node:crypto";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import OpenAI from "openai";
import { readRooms } from "@cozytopia/server/readRooms";
import { PUBLIC_ROOMS } from "../src/publicRooms";
import { CASES, issues, registerLamps, roomSystems, runOne, score, secs, summarize, type Result } from "../evals/rooms";
import { pool } from "../evals/util";

// --- Running ----------------------------------------------------------------

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const DEFAULT_MODELS = [
  "google/gemini-3.7-flash",
  "anthropic/claude-haiku-5.5",
  "openai/gpt-5.6-luna",
  "google/gemini-3.1-flash-lite",
  "openai/gpt-5.4-mini",
  "deepseek/deepseek-v4-flash",
];

/** Re-score saved results with the current checks (no model calls). */
function rescore(file: string) {
  registerLamps(readRooms(PUBLIC_ROOMS));
  const results = readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const r = JSON.parse(line) as Result;
      const c = CASES.find((x) => x.id === r.case);
      return c ? { ...r, label: r.label ?? r.model, ...score(c, r.output, r.error, r.base) } : null;
    })
    .filter((r): r is Result => r !== null);
  console.log(`${summarize(results)}\n\n${issues(results)}`);
}

async function main() {
  const again = arg("rescore");
  if (again) return rescore(again);
  const apiKey = process.env.AI_GATEWAY_ROOM_API_KEY || process.env.AI_GATEWAY_API_KEY || process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error("Set AI_GATEWAY_ROOM_API_KEY (or OPENAI_API_KEY): `set -a; source .env; set +a`.");
  const client = new OpenAI({ apiKey, baseURL: process.env.OPENAI_BASE_URL });
  const models = (arg("models") ?? DEFAULT_MODELS.join(","))
    .split(",")
    .map((m) => m.trim())
    .filter(Boolean);
  const runs = Number(arg("runs") ?? 1);
  const concurrency = Number(arg("concurrency") ?? 3);
  const only = arg("only");
  const reasoning = arg("reasoning");
  const out = arg("out") ?? path.join(tmpdir(), "cozytopia-model-eval");
  mkdirSync(path.join(out, "outputs"), { recursive: true });

  const systems = roomSystems();
  const hash = createHash("sha256")
    .update(systems.full + systems.patch)
    .digest("hex")
    .slice(0, 12);
  console.log(`system prompts: full ${systems.full.length} chars, patch ${systems.patch.length} chars, hash ${hash}`);

  const cases = CASES.filter((c) => !only || c.id.startsWith(only));
  const jobs = models.flatMap((m) => cases.flatMap((c) => Array.from({ length: runs }, (_, i) => ({ m, c, run: i + 1 }))));
  const results: Result[] = [];
  const file = path.join(out, "results.jsonl");
  await Promise.all(
    models.map((m) =>
      pool(
        jobs.filter((j) => j.m === m),
        concurrency,
        async ({ c, run }) => {
          const r = await runOne(client, m, c, run, systems, reasoning);
          results.push(r);
          appendFileSync(file, JSON.stringify({ ...r, promptHash: hash }) + "\n");
          writeFileSync(path.join(out, "outputs", `${m.replace(/\//g, "__")}--${c.id}--${run}.lang`), r.output);
          console.log(
            `${r.valid ? "ok  " : "FAIL"} ${r.label} ${c.id}#${run} ${secs(r.totalMs)}${r.cost !== undefined ? ` $${r.cost.toFixed(4)}` : ""}${r.task ? ` [task: ${r.task}]` : ""}${r.problems.length ? ` ${r.problems.join("; ").slice(0, 200)}` : ""}`,
          );
        },
      ),
    ),
  );
  console.log(`\n${summarize(results)}\n\n${issues(results)}`);
  console.log(`\nspend: $${results.reduce((s, r) => s + (r.cost ?? 0), 0).toFixed(4)}; results in ${file}`);
}

void main().catch((e) => {
  console.error(e);
  process.exit(1);
});
