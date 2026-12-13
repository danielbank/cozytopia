/**
 * Run scripted students through the Planning session, turn by turn, with the
 * app's own prompt, session rules and turn reader. One session prints each
 * question, the answer given, the final plan as the stickies code builds, and
 * the tokens; a batch runs every setup × student × run and scores them.
 *
 *   set -a; source .env; set +a
 *   npx vite-node --config vitest.config.ts scripts/planning-run.ts -- --student busy --model google/gemini-3.1-flash-lite
 *   npx vite-node --config vitest.config.ts scripts/planning-run.ts -- --batch --runs 3 --out /tmp/planning-eval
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
import { makeCountdown } from "@/room/board/countdown";
import { makeSticky, type BoardSticky } from "@/room/board/model";
import { planningPrompt } from "@/planning/prompt";
import {
  answer,
  boardForPlanning,
  messagesFor,
  settleDates,
  overLimit,
  parseWhen,
  shouldBuild,
  startSession,
  trimmedToday,
  TURN_LIMIT,
  type Answer,
  type Energy,
  type LevelAnswer,
  type SessionState,
} from "@/planning/session";
import { buildSystem, stepCap } from "@/planning/system";
import { readTurn, todayOf, type Next, type Part } from "@/planning/turn";

interface Student {
  energy: Energy;
  level: LevelAnswer[];
  board?: BoardSticky[];
  /** The answer to the nth question. */
  answer: (n: Next, i: number) => Answer;
}

const pick = (n: Next, ...want: string[]): Answer => {
  if (n.kind !== "ask") return n.kind === "text" ? { kind: "text", text: want.join(", ") } : { kind: "check", choice: "looks good" };
  const got = n.chips.filter((c) => want.some((w) => c.toLowerCase().includes(w)));
  return got.length ? { kind: "chips", picked: n.multi ? got : [got[0]!] } : { kind: "chips", picked: [n.chips[0]!] };
};

/** The vague student's typed answers, in order; then "nothing" for the rest. */
const VAGUE = ["maths sheet soon, a test sometime next week", "english essay before break", "a science project, end of term"];

const STUDENTS: Record<string, Student> = {
  low: { energy: "low", level: ["sort of", "not really", "not really"], answer: (n) => (n.kind === "check-today" ? { kind: "check", choice: "too much" } : pick(n, "homework", "test", "nothing")) },
  idk: {
    energy: "OK",
    level: ["not really", "sort of", "not really"],
    answer: (n, i) => (n.kind === "check-today" ? { kind: "check", choice: "steps too big" } : i < 1 ? { kind: "chips", picked: [], typed: "idk school stuff" } : i < 2 ? { kind: "idk" } : pick(n, "worksheet", "reading", "not sure")),
  },
  typed: {
    energy: "good",
    level: ["yes", "yes", "sort of"],
    answer: (n, i) =>
      n.kind === "text"
        ? { kind: "text", text: i === 0 ? "maths worksheet due Tue, read ch 3 of Of Mice and Men by Thu, spanish vocab quiz Wed" : "history project on the Silk Road due Jan 22, chem test Jan 15" }
        : n.kind === "ask"
          ? pick(n, "no", "nope", "get going")
          : { kind: "check", choice: "looks good" },
  },
  busy: {
    energy: "OK",
    level: ["yes", "sort of", "sort of"],
    answer: (n) =>
      n.kind === "ask" ? pick(n, "project", "homework", "club", "sport", "put it off", "phone", "mid-jan") : n.kind === "check-steps" ? { kind: "check", choice: "smaller steps" } : n.kind === "check-today" ? { kind: "check", choice: "looks good" } : { kind: "text", text: "a project" },
  },
  folder: {
    energy: "OK",
    level: ["sort of", "sort of", "not really"],
    board: [
      makeSticky({ text: "## Tonight\n- [x] Read ch. 2\n- [ ] Bio worksheet p. 14\n- [ ] Email Ms Park about the field trip form" }),
      makeSticky({ text: "Ideas for the art portfolio: charcoal hands, the bus stop" }),
      makeSticky({ kind: "countdown", text: "Finals", countdown: makeCountdown([{ label: "Bio final", date: "2027-01-20" }]) }),
    ],
    answer: (n) => (n.kind === "ask" ? pick(n, "homework", "nothing", "nope") : { kind: "check", choice: "looks good" }),
  },
  vague: {
    energy: "OK",
    level: ["sort of", "sort of", "not really"],
    answer: (n, i) => {
      if (n.kind === "check-today" || n.kind === "check-steps") return { kind: "check", choice: "looks good" };
      const said = VAGUE[i];
      if (!said) return pick(n, "nothing", "nope", "no");
      return n.kind === "text" ? { kind: "text", text: said } : { kind: "chips", picked: [], typed: said };
    },
  },
};

interface Setup {
  label: string;
  model: string;
  reasoning?: string;
  /** The gateway's automatic prompt caching (providerOptions.gateway.caching = "auto"). */
  caching?: boolean;
}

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

// --- Flags --------------------------------------------------------------------

/** What the student said, lowercase: typed text and picked chips, one bit per comma or line. */
function answerBits(s: SessionState): string[] {
  return s.exchanges
    .flatMap((e) => (e.answer.kind === "chips" ? [...e.answer.picked, e.answer.typed ?? ""] : e.answer.kind === "text" ? [e.answer.text] : []))
    .flatMap((t) => t.toLowerCase().split(/[\n,;]+/))
    .map((t) => t.trim())
    .filter(Boolean);
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/**
 * The dates a student actually gave: a day they named ("Tue", "Jan 15",
 * "tomorrow"), a month they named (any day in it; not a semester-end chip),
 * or a date on their old Board. "Next week", "soon" or "before break" give none.
 */
export function givenDates(s: SessionState, board: readonly BoardSticky[], today: string): { days: Set<string>; months: Set<string> } {
  const days = new Set<string>(board.flatMap((x) => (x.kind === "countdown" ? (x.countdown?.events ?? []).map((e) => e.date) : [])).filter(Boolean));
  const months = new Set<string>();
  for (const bit of answerBits(s)) {
    const vagueWeek = /\bnext week\b/.test(bit) && !/\b(mon|tue|wed|thu|fri|sat|sun)/.test(bit);
    const d = vagueWeek ? null : parseWhen(bit, today);
    if (d) days.add(d);
    if (/^ends\b/.test(bit)) continue;
    const m = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/.exec(bit);
    if (m) months.add(String(MONTHS.indexOf(m[1]!) + 1).padStart(2, "0"));
  }
  return { days, months };
}

const LABEL_DATE = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2}\b|\b\d{1,2}\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)|\b\d{4}-\d{2}-\d{2}\b|\b(mon|tues?|wed|thur?s?|fri|sat|sun)(day)?\b/i;

/** Things in a plan the student never said: due dates and payoffs. */
export function inventedFlags(plan: readonly Part[], s: SessionState, board: readonly BoardSticky[], today: string): string[] {
  const out: string[] = [];
  const { days, months } = givenDates(s, board, today);
  const said = answerBits(s).join(" ");
  for (const p of plan) {
    if (p.kind !== "deadline") continue;
    if (/^\d{4}-\d{2}-\d{2}$/.test(p.due) && !days.has(p.due) && !months.has(p.due.slice(5, 7))) out.push(`date: ${p.label} ${p.due}`);
    else if (!p.due && LABEL_DATE.test(p.label) && !LABEL_DATE.test(said)) out.push(`date in label: ${p.label}`);
  }
  const t = todayOf(plan);
  if (t?.payoff) {
    const words = t.payoff.toLowerCase().split(/[^a-z]+/).filter((w) => w.length >= 4);
    if (!words.some((w) => said.includes(w))) out.push(`payoff: ${t.payoff}`);
  }
  return out;
}

// --- One session ----------------------------------------------------------------

interface TurnLog {
  question: string;
  answer?: Answer;
  problems: string[];
  /** Until the question could show / the whole turn. */
  waitMs: number;
  totalMs: number;
}

export interface SessionResult {
  setup: string;
  student: string;
  run: number;
  level: string;
  mode: string;
  turns: TurnLog[];
  finalTurn: string;
  stickies: string[];
  flags: string[];
  /** The hard checks that failed. */
  fails: string[];
  tokensIn: number;
  /** Input tokens read from the prompt cache. */
  tokensCached: number;
  tokensOut: number;
  cost: number;
  error?: string;
}

const describe = (n: Next | null) =>
  !n ? "?" : n.kind === "ask" ? `${n.question} [${n.chips.join(" | ")}]${n.multi ? " (multi)" : ""}` : n.kind === "text" ? `✎ ${n.question} (e.g. ${n.examples.join(" / ")})` : n.kind === "check-steps" ? `check-steps ${n.project}` : n.kind;

async function runSession(client: OpenAI, setup: Setup, who: string, run: number, today: string, log?: (line: string) => void): Promise<SessionResult> {
  const student = STUDENTS[who]!;
  const system = planningPrompt();
  const board = student.board ?? [];
  let s: SessionState = startSession(student.energy, student.level);
  const res: SessionResult = { setup: setup.label, student: who, run, level: s.level, mode: s.mode, turns: [], finalTurn: "", stickies: [], flags: [], fails: [], tokensIn: 0, tokensCached: 0, tokensOut: 0, cost: 0 };
  const startPath = s.path;
  let last = "";
  let forced = false;
  try {
    for (let i = 0; i < 16; i++) {
      const messages = messagesFor(s, { today, timeZone: "America/Phoenix", board: boardForPlanning(board) });
      const t0 = Date.now();
      let waitMs = 0;
      const stream = await client.chat.completions.create({
        model: setup.model,
        stream: true,
        stream_options: { include_usage: true },
        messages: [{ role: "system", content: system }, ...messages],
        ...(setup.reasoning ? { reasoning_effort: setup.reasoning as "low" } : {}),
        // AI Gateway's extension field, not in the OpenAI SDK's types.
        ...(setup.caching ? { providerOptions: { gateway: { caching: "auto" } } } : {}),
      } as OpenAI.Chat.Completions.ChatCompletionCreateParamsStreaming);
      last = "";
      for await (const chunk of stream) {
        last += chunk.choices[0]?.delta?.content ?? "";
        if (!waitMs && last && readTurn(last, true).next) waitMs = Date.now() - t0;
        const u = chunk.usage as (Record<string, unknown> & { prompt_tokens?: number; completion_tokens?: number; prompt_tokens_details?: { cached_tokens?: number } }) | undefined;
        if (u) {
          res.tokensIn += u.prompt_tokens ?? 0;
          res.tokensCached += u.prompt_tokens_details?.cached_tokens ?? 0;
          res.tokensOut += u.completion_tokens ?? 0;
          if (typeof u.cost === "number") res.cost += u.cost;
        }
      }
      const totalMs = Date.now() - t0;
      const t = readTurn(last);
      const n = t.next;
      const entry: TurnLog = { question: describe(n), problems: t.problems, waitMs: waitMs || totalMs, totalMs };
      res.turns.push(entry);
      if (t.problems.length) log?.(`  ! problems: ${t.problems.join("; ")}\n${last}`);
      if (n?.kind === "text" && s.mode === "tap") res.fails.push(`AskText in tap mode (turn ${i + 1})`);
      if (shouldBuild(s, n)) {
        forced = overLimit(s) && n?.kind !== "done";
        log?.(`${i + 1}. ${n?.kind ?? "?"} → build`);
        break;
      }
      const a = student.answer(n!, i);
      entry.answer = a;
      log?.(`${i + 1}. ${entry.question}\n   → ${JSON.stringify(a)}`);
      s = answer(s, last, a);
    }
  } catch (err) {
    res.error = err instanceof Error ? err.message : String(err);
    res.fails.push(`error: ${res.error}`);
    return res;
  }
  res.finalTurn = last;
  const plan = readTurn(last).plan;
  const low = student.energy === "low";

  // Hard checks.
  const unparsed = res.turns.filter((t) => t.problems.length).length;
  if (unparsed) res.fails.push(`${unparsed} turn(s) didn't parse`);
  if (forced) res.fails.push("hit the turn limit");
  if (res.turns.length > TURN_LIMIT[s.mode]) res.fails.push(`${res.turns.length} turns`);
  if (startPath === "short") {
    const firstCheck = res.turns.findIndex((t) => t.question === "check-today");
    const asked = (firstCheck < 0 ? res.turns : res.turns.slice(0, firstCheck)).filter((t) => t.question !== "check-today" && t.question !== "done").length;
    if (asked > 2) res.fails.push(`short path asked ${asked} questions`);
  }
  const t = todayOf(plan);
  const cap = Math.min(stepCap(s.level, low), s.mode === "tap" ? (low ? 10 : 15) : Infinity);
  if (!t || t.must.length < 1 || t.must.length > 3) res.fails.push(`Today has ${t?.must.length ?? 0} Musts`);
  else if (t.must.some((m) => m.minutes < 1 || m.minutes > cap)) res.fails.push(`a Must outside 1–${cap} min`);
  if (t && !t.tomorrow) res.fails.push("no tomorrow step");
  res.flags = inventedFlags(plan, s, board, today);

  // The stickies as the app would build them, backstops included.
  const settled = settleDates(plan, s, board, today);
  const all = settled.plan;
  const earlier = s.exchanges.map((e) => readTurn(e.turn).plan);
  for (const p of buildSystem({ plan: all, level: s.level, today, lowDay: low, old: board, earlier, trimToday: trimmedToday(s), unsure: settled.unsure })) {
    const x = p.sticky;
    res.stickies.push(`--- ${x.plan?.part} (${p.zone})${x.kind === "countdown" ? ": " + (x.countdown?.events ?? []).map((e) => `${e.label} ${e.date || "(no date yet)"}`).join("; ") : x.kind === "timer" ? `: ${x.timer?.minutes} min` : ""}${x.kind === "study" ? "\n" + x.text : ""}`);
  }
  return res;
}

// --- Batch ----------------------------------------------------------------------

const median = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2;
};

async function pool<T>(items: T[], n: number, f: (x: T) => Promise<void>) {
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (i < items.length) await f(items[i++]!);
  }));
}

function summary(results: SessionResult[]): string {
  const rows = ["| setup | sessions | pass (no fails, no flags) | hard fails | invented flags | median wait / turn | median turn total | median turns | input cached | $ / session | $ total |", "|---|---|---|---|---|---|---|---|---|---|---|"];
  for (const label of [...new Set(results.map((r) => r.setup))]) {
    const rs = results.filter((r) => r.setup === label);
    const turns = rs.flatMap((r) => r.turns);
    const total = rs.reduce((s, r) => s + r.cost, 0);
    rows.push(
      `| ${label} | ${rs.length} | ${rs.filter((r) => !r.fails.length && !r.flags.length).length} | ${rs.reduce((s, r) => s + r.fails.length, 0)} | ${rs.reduce((s, r) => s + r.flags.length, 0)} | ${(median(turns.map((t) => t.waitMs)) / 1000).toFixed(1)}s | ${(median(turns.map((t) => t.totalMs)) / 1000).toFixed(1)}s | ${median(rs.map((r) => r.turns.length))} | ${Math.round((100 * rs.reduce((s, r) => s + r.tokensCached, 0)) / Math.max(1, rs.reduce((s, r) => s + r.tokensIn, 0)))}% | $${(total / rs.length).toFixed(4)} | $${total.toFixed(3)} |`,
    );
  }
  const issues = results
    .filter((r) => r.fails.length || r.flags.length)
    .map((r) => `- ${r.setup} · ${r.student}#${r.run}: ${[...r.fails, ...r.flags].join("; ")}`);
  return [...rows, "", "## Flagged sessions", ...issues].join("\n");
}

function transcript(r: SessionResult): string {
  return [
    `# ${r.setup} · ${r.student}#${r.run} · level ${r.level}, mode ${r.mode}`,
    ...r.turns.map((t, i) => `${i + 1}. ${t.question} (${(t.waitMs / 1000).toFixed(1)}s / ${(t.totalMs / 1000).toFixed(1)}s)${t.answer ? `\n   → ${JSON.stringify(t.answer)}` : ""}${t.problems.length ? `\n   ! ${t.problems.join("; ")}` : ""}`),
    `\nfails: ${r.fails.join("; ") || "none"}\nflags: ${r.flags.join("; ") || "none"}`,
    "\n## Final turn\n" + r.finalTurn,
    "\n## Stickies\n" + r.stickies.join("\n"),
    `\ntokens in ${r.tokensIn} (${r.tokensCached} cached), out ${r.tokensOut}, $${r.cost.toFixed(4)}`,
  ].join("\n");
}

async function main() {
  const apiKey = process.env.AI_GATEWAY_API_KEY || process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error("Set AI_GATEWAY_API_KEY (or OPENAI_API_KEY): `set -a; source .env; set +a`.");
  const baseURL = process.env.OPENAI_BASE_URL || (process.env.AI_GATEWAY_API_KEY ? "https://ai-gateway.vercel.sh/v1" : undefined);
  const client = new OpenAI({ apiKey, baseURL });
  const today = arg("today", "2026-12-12");

  if (!flag("batch")) {
    const setup: Setup = { label: arg("model", "google/gemini-3.1-flash-lite"), model: arg("model", "google/gemini-3.1-flash-lite"), reasoning: arg("reasoning", "") || undefined };
    const who = arg("student", "busy");
    console.log(`# ${who} · ${setup.label}${setup.reasoning ? `@${setup.reasoning}` : ""}`);
    const r = await runSession(client, setup, who, 1, today, (l) => console.log(l));
    console.log(transcript(r).split("\n").slice(r.turns.length + 1).join("\n"));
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
    console.log(`${r.fails.length || r.flags.length ? "FLAG" : "ok  "} ${setup.label} ${who}#${run} ${r.turns.length} turns $${r.cost.toFixed(4)} ${[...r.fails, ...r.flags].join("; ").slice(0, 200)}`);
  });
  const text = summary(results);
  writeFileSync(path.join(out, "summary.md"), text);
  console.log("\n" + text);
}

if (!process.env.VITEST) void main();
