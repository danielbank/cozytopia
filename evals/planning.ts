/**
 * The Planning model's eval: runs a scripted student (./datasets/planning-students)
 * through the Planning session, turn by turn, with the app's own prompt,
 * session rules and turn reader, then scores the session.
 *
 * Hard checks (`fails`): a turn that doesn't parse, AskText in tap mode, a
 * short path that ran long, the turn limit reached, or a Today that isn't
 * clear at the end (1–3 Musts within the step cap, and a tomorrow step).
 * Flags: a due date the student never gave (typed, picked or on their old
 * Board), or a payoff they never named.
 */

import OpenAI from "openai";
import type { BoardSticky } from "@/room/board/model";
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
  type SessionState,
} from "@/planning/session";
import { buildSystem, stepCap } from "@/planning/system";
import { readTurn, todayOf, type Next, type Part } from "@/planning/turn";
import { STUDENTS } from "./datasets/planning-students";
import { median } from "./util";
import { MAX_OUTPUT_TOKENS } from "@/app/api/generate/models";

export { STUDENTS };

export interface Setup {
  label: string;
  model: string;
  reasoning?: string;
  /** The gateway's automatic prompt caching (providerOptions.gateway.caching = "auto"). */
  caching?: boolean;
}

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

export interface TurnLog {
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

export async function runSession(client: OpenAI, setup: Setup, who: string, run: number, today: string, log?: (line: string) => void): Promise<SessionResult> {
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
        max_completion_tokens: MAX_OUTPUT_TOKENS,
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

export function summary(results: SessionResult[]): string {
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

export function transcript(r: SessionResult): string {
  return [
    `# ${r.setup} · ${r.student}#${r.run} · level ${r.level}, mode ${r.mode}`,
    ...r.turns.map((t, i) => `${i + 1}. ${t.question} (${(t.waitMs / 1000).toFixed(1)}s / ${(t.totalMs / 1000).toFixed(1)}s)${t.answer ? `\n   → ${JSON.stringify(t.answer)}` : ""}${t.problems.length ? `\n   ! ${t.problems.join("; ")}` : ""}`),
    `\nfails: ${r.fails.join("; ") || "none"}\nflags: ${r.flags.join("; ") || "none"}`,
    "\n## Final turn\n" + r.finalTurn,
    "\n## Stickies\n" + r.stickies.join("\n"),
    `\ntokens in ${r.tokensIn} (${r.tokensCached} cached), out ${r.tokensOut}, $${r.cost.toFixed(4)}`,
  ].join("\n");
}
