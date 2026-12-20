/**
 * Run scripted students through the Planning session, turn by turn, with the
 * app's own prompt, session rules and turn reader. One session prints each
 * question, the answer given, the final plan as the stickies code builds, and
 * the tokens; a batch runs every setup × student × run and scores them.
 * The students and scoring live in evals/ (shared with `npm run eval`, which
 * gates the current model against a baseline); this compares setups.
 *
 *   set -a; source .env; set +a
 *   pnpm exec vite-node --config vitest.config.ts scripts/planning-run.ts -- --student busy --model google/gemini-3.1-flash-lite
 *   pnpm exec vite-node --config vitest.config.ts scripts/planning-run.ts -- --batch --runs 3 --out /tmp/planning-eval
 *
 * Students: low (low energy, short path), idk (vague, tap mode), typed (Owned,
 * typed mode), busy (a project and a club), folder (old stickies to fold in),
 * vague (says "soon", "before break", never a date or a payoff).
 *
 * Options: --reasoning (none|low|…: sent as reasoning_effort; default nothing),
 * --setups (batch: comma list of setup labels), --students (batch: comma list),
 * --concurrency (batch, default 6), --today (YYYY-MM-DD).
 *
 * Each session is flagged automatically: a due date the student never gave
 * (typed, picked or on their old Board), a payoff they never named, a turn
 * that doesn't parse, AskText in tap mode, a short path that ran long, the
 * turn limit reached, or a Today that isn't clear at the end.
 */

import { mkdirSync, writeFileSync, appendFileSync } from "node:fs";
import path from "node:path";
import OpenAI from "openai";
import { STUDENTS, runSession, summary, transcript, type SessionResult, type Setup } from "../evals/planning";
import { pool } from "../evals/util";

/** Ticket 53's five setups. "off" on Anthropic models sends none, so nothing thinks by default. */
const SETUPS: Setup[] = [
  { label: "flash-lite", model: "google/gemini-3.1-flash-lite" },
  { label: "gemini-3.7-flash", model: "google/gemini-3.7-flash" },
  { label: "haiku-off", model: "anthropic/claude-haiku-5.5", reasoning: "none" },
  { label: "sonnet-off", model: "anthropic/claude-sonnet-5.5", reasoning: "none" },
  { label: "sonnet-low", model: "anthropic/claude-sonnet-5.5", reasoning: "low" },
  { label: "sonnet-low-cached", model: "anthropic/claude-sonnet-5.5", reasoning: "low", caching: true },
];

const arg = (name: string, d: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1]! : d;
};
const flag = (name: string) => process.argv.includes(`--${name}`);

async function main() {
  const apiKey = process.env.AI_GATEWAY_ROOM_API_KEY || process.env.AI_GATEWAY_API_KEY || process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error("Set AI_GATEWAY_ROOM_API_KEY (or OPENAI_API_KEY): `set -a; source .env; set +a`.");
  const baseURL =
    process.env.OPENAI_BASE_URL ||
    (process.env.AI_GATEWAY_ROOM_API_KEY || process.env.AI_GATEWAY_API_KEY ? "https://ai-gateway.vercel.sh/v1" : undefined);
  const client = new OpenAI({ apiKey, baseURL });
  const today = arg("today", "2026-12-12");

  if (!flag("batch")) {
    const setup: Setup = {
      label: arg("model", "google/gemini-3.1-flash-lite"),
      model: arg("model", "google/gemini-3.1-flash-lite"),
      reasoning: arg("reasoning", "") || undefined,
    };
    const who = arg("student", "busy");
    console.log(`# ${who} · ${setup.label}${setup.reasoning ? `@${setup.reasoning}` : ""}`);
    const r = await runSession(client, setup, who, 1, today, (l) => console.log(l));
    console.log(
      transcript(r)
        .split("\n")
        .slice(r.turns.length + 1)
        .join("\n"),
    );
    return;
  }

  const runs = Number(arg("runs", "3"));
  const wantSetups = arg("setups", "").split(",").filter(Boolean);
  const wantStudents = arg("students", "").split(",").filter(Boolean);
  const setups = wantSetups.length ? SETUPS.filter((x) => wantSetups.includes(x.label)) : SETUPS;
  const students = wantStudents.length ? wantStudents : Object.keys(STUDENTS);
  const out = arg("out", path.join(process.cwd(), ".planning-eval"));
  mkdirSync(path.join(out, "sessions"), { recursive: true });
  const jobs = setups.flatMap((setup) => students.flatMap((who) => Array.from({ length: runs }, (_, i) => ({ setup, who, run: i + 1 }))));
  const results: SessionResult[] = [];
  await pool(jobs, Number(arg("concurrency", "6")), async ({ setup, who, run }) => {
    const r = await runSession(client, setup, who, run, today);
    results.push(r);
    appendFileSync(path.join(out, "results.jsonl"), JSON.stringify(r) + "\n");
    writeFileSync(path.join(out, "sessions", `${setup.label}-${who}-${run}.md`), transcript(r));
    console.log(
      `${r.fails.length || r.flags.length ? "FLAG" : "ok  "} ${setup.label} ${who}#${run} ${r.turns.length} turns $${r.cost.toFixed(4)} ${[...r.fails, ...r.flags].join("; ").slice(0, 200)}`,
    );
  });
  const text = summary(results);
  writeFileSync(path.join(out, "summary.md"), text);
  console.log("\n" + text);
}

if (!process.env.VITEST) void main();
