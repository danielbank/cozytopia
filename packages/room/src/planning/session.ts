/**
 * The Planning session's rules that code owns, apart from the model:
 *
 *   - the two fixed questions, energy first and the level sticky second
 *     (asked by the pad itself, before the model's first turn);
 *   - scoring the level, which picks the mode (typed only at Owned on a
 *     normal day) and the step caps;
 *   - the path (short on a low day, or after two skips in a row);
 *   - the turn limit (10 typed, 12 tapped), at which the plan is built;
 *   - what the model sees of each answer.
 *
 * The model picks and words the questions in between. Pure, so it's tested.
 */

import { isCalendarDate } from "../board/countdown";
import type { BoardSticky } from "../board/model";
import { isOwn, openTodos } from "./putAway";
import { stepCap, type Level } from "./system";
import { readTurn, unfence, type Next, type Part } from "./turn";

export type Energy = "low" | "OK" | "good";
export const ENERGY: readonly Energy[] = ["low", "OK", "good"];

export const LEVEL_ROWS = [
  "Do you keep track of when things are due?",
  "Do you break big work into steps?",
  "Do you start homework without someone reminding you?",
] as const;
export type LevelAnswer = "yes" | "sort of" | "not really" | "skip";
export const LEVEL_CHIPS: readonly LevelAnswer[] = ["yes", "sort of", "not really"];

/** What each level changes on the wall, one line each. */
export const LEVEL_MEANS: Record<Level, string> = {
  Carried: "Every step written out, and a day to start each thing",
  Shared: "The first steps written; the day to start and the day it's due",
  Owned: "When things are due; you pick the day to start",
};

/** yes = 2, sort of = 1, anything else 0; 0–2 Carried, 3–4 Shared, 5–6 Owned. */
export function scoreLevel(answers: readonly (LevelAnswer | undefined)[]): Level {
  const n = answers.reduce((sum, a) => sum + (a === "yes" ? 2 : a === "sort of" ? 1 : 0), 0);
  return n <= 2 ? "Carried" : n <= 4 ? "Shared" : "Owned";
}

export type Mode = "tap" | "typed";
/** Typing a detailed plan is itself a sign of strong planning: typed mode only at Owned, never on a low day. */
export const modeFor = (level: Level, energy: Energy): Mode => (level === "Owned" && energy !== "low" ? "typed" : "tap");

export type Path = "short" | "full";

/** Answers the model may get; the pad words the chips for the checks. */
export type Answer =
  | { kind: "chips"; picked: string[]; typed?: string }
  | { kind: "text"; text: string }
  | { kind: "skip" }
  | { kind: "idk" }
  | { kind: "check"; choice: string }
  | { kind: "buttons" }
  | { kind: "build-now" };

export const TODAY_CHECK = ["looks good", "too much", "steps too big", "not sure"] as const;
export const STEPS_CHECK = ["looks good", "fewer, bigger steps", "smaller steps", "I'll fix it later"] as const;

/** What a check's chip tells the model to do. */
const CHECK_SAYS: Record<string, string> = {
  "looks good": "looks good.",
  "too much": "too much. Drop If-there's-time and keep only 1–2 Musts.",
  "steps too big": "steps too big. Split them into smaller steps.",
  "not sure": "not sure. Keep it as it is.",
  "fewer, bigger steps": "fewer, bigger steps. Merge them.",
  "smaller steps": "smaller steps. Split them further.",
  "I'll fix it later": "I'll fix it later. Keep it as it is.",
};

/** One question the model asked, and the answer. */
interface Exchange {
  /** The model's turn, as it wrote it. */
  turn: string;
  answer: Answer;
  /** What code told the model with the answer (a path switch, the last turn…). */
  notes?: string[];
}

export interface SessionState {
  energy: Energy;
  levelAnswers: LevelAnswer[];
  /** The score's level; the student's own choice comes at the end. */
  level: Level;
  mode: Mode;
  path: Path;
  exchanges: Exchange[];
  /** Typed mode's example answers, picked once so every turn's opening message (and the gateway's cache) stays the same. Older saved sessions have none. */
  examples?: TypedExamples;
}

interface TypedExamples {
  /** For "What's due in the next few days?". */
  soon: string[];
  /** For "Anything big before the semester ends?". */
  big: string[];
}

/** One subject each, so the three a student sees never cluster on maths and science. */
const SOON_EXAMPLES = [
  "maths sheet Tue",
  "read ch. 3 by Thu",
  "Spanish vocab quiz Fri",
  "English essay draft Wed",
  "chem lab write-up Thu",
  "history reading Mon",
  "geography map Wed",
  "French oral Tue",
  "art sketchbook Fri",
  "coding exercise Thu",
  "physics problems Wed",
  "bio diagram Tue",
  "book report Fri",
  "econ worksheet Thu",
  "music practice log Fri",
];
const BIG_EXAMPLES = [
  "history project mid-Jan",
  "science test",
  "English coursework",
  "art portfolio",
  "Spanish speaking exam",
  "chemistry practical",
  "computer science project",
  "drama performance",
  "geography fieldwork report",
  "maths final",
  "music recital",
  "biology exam",
  "French presentation",
  "economics essay",
];

/** `n` different picks from `pool`. */
function pickFrom(pool: readonly string[], n: number, random: () => number): string[] {
  const left = [...pool];
  return Array.from({ length: Math.min(n, left.length) }, () => left.splice(Math.floor(random() * left.length), 1)[0]!);
}

function pickExamples(random: () => number = Math.random): TypedExamples {
  return { soon: pickFrom(SOON_EXAMPLES, 3, random), big: pickFrom(BIG_EXAMPLES, 3, random) };
}

export const TURN_LIMIT: Record<Mode, number> = { typed: 10, tap: 12 };

/** Each check at most this often: Today twice, a Breakdown once. */
const CHECK_LIMIT = { today: 2, steps: 1 };

export function startSession(energy: Energy, levelAnswers: LevelAnswer[], random: () => number = Math.random): SessionState {
  const level = scoreLevel(levelAnswers);
  return {
    energy,
    levelAnswers,
    level,
    mode: modeFor(level, energy),
    path: energy === "low" ? "short" : "full",
    exchanges: [],
    examples: pickExamples(random),
  };
}

const vague = (a: Answer) => a.kind === "skip" || a.kind === "idk";

/** Two skips or "I don't know"s in a row switch to the short path. */
export function pathAfter(s: SessionState): Path {
  if (s.path === "short") return "short";
  const last = s.exchanges.slice(-2);
  return last.length === 2 && last.every((e) => vague(e.answer)) ? "short" : "full";
}

/** How the model sees an answer. */
export function answerText(a: Answer): string {
  switch (a.kind) {
    case "chips":
      return (
        [a.picked.length ? `Picked: ${a.picked.join(", ")}.` : "", a.typed ? `Typed: ${JSON.stringify(a.typed)}` : ""]
          .filter(Boolean)
          .join(" ") || "Skipped."
      );
    case "text":
      return `Typed: ${JSON.stringify(a.text)}`;
    case "skip":
      return "Skipped.";
    case "idk":
      return "I don't know.";
    case "check":
      return `Check: ${CHECK_SAYS[a.choice] ?? a.choice}`;
    case "buttons":
      return "The student would rather tap than type: ask that again as an Ask with chips.";
    case "build-now":
      return "Build it now: answer with Done() and your best full plan.";
  }
}

/** A typed answer long enough to suggest typing the rest. */
export const isDetailed = (text: string) => text.trim().length >= 60 || text.trim().split(/\s+/).length >= 10;

/** How many times each check has been asked so far. */
function checksAsked(s: SessionState): { today: number; steps: number } {
  let today = 0,
    steps = 0;
  for (const e of s.exchanges) {
    const n = readTurn(e.turn).next;
    if (n?.kind === "check-today") today++;
    if (n?.kind === "check-steps") steps++;
  }
  return { today, steps };
}

/** The model has had its turns: the next one must be Done(). */
const lastTurn = (s: SessionState) => s.exchanges.length >= TURN_LIMIT[s.mode] - 1;
/** Past the limit: build from the plan as it stands, whatever the model asked. */
export const overLimit = (s: SessionState) => s.exchanges.length >= TURN_LIMIT[s.mode];

/** Whether the pad should build now instead of showing `next`. */
export function shouldBuild(s: SessionState, next: Next | null): boolean {
  if (!next || next.kind === "done") return true;
  if (overLimit(s)) return true;
  const asked = checksAsked(s);
  // A check past its limit: build rather than ask again.
  if (next.kind === "check-today" && asked.today >= CHECK_LIMIT.today) return true;
  return false;
}

/** "too much" at a Today check: trim Today in code too, whatever the model rewrote. */
export const trimmedToday = (s: SessionState) => s.exchanges.some((e) => e.answer.kind === "check" && e.answer.choice === "too much");

/** A dated thing already on the student's wall: its plain name and the day it's due. */
interface BoardDate {
  label: string;
  due: string;
}

/** A row's name without what a plan added to it: "Start X", "X due", "X · due Jan 15", "X (due Jan 15)". */
const plainName = (label: string) =>
  label
    .replace(/\s*·\s*due\s+[A-Z][a-z]{2}\s+\d{1,2}\s*$/i, "")
    .replace(/\s*\((?:due|by)[^)]*\)\s*/gi, " ")
    .replace(/^start\s+/i, "")
    .replace(/\s+due$/i, "")
    .trim();

/**
 * The dated things on the old wall, each with the day it's DUE: Dates rows
 * (a start row's stored due, else the due its label names, else its own
 * date) and the "This week" lines on last plan's Today. Undated rows aren't here.
 */
function boardDates(board: readonly BoardSticky[], today: string): BoardDate[] {
  const out: BoardDate[] = [];
  for (const x of board) {
    if (x.temporary) continue;
    if (x.kind === "countdown") {
      for (const e of x.countdown?.events ?? []) {
        const label = plainName(e.label);
        const named = /\bdue\s+([A-Z][a-z]{2}\s+\d{1,2})\b/i.exec(e.label);
        // A "Start X" row with no due it can name says nothing about when X is due.
        const due = e.due ?? (named ? parseWhen(named[1]!, e.date || today) : /^start\s/i.test(e.label) ? null : e.date);
        if (label && due && isCalendarDate(due)) out.push({ label, due });
      }
    } else if (x.plan?.part === "today") {
      // "- Tue, Dec 15 · Bio quiz", dated from the day that plan was built.
      for (const l of x.text.split("\n")) {
        const m = /^\s*-\s+\w{3},\s+(\w{3}\s+\d{1,2})\s+·\s+(.+)$/.exec(l);
        const due = m ? parseWhen(m[1]!, x.plan.day ?? today) : null;
        if (m && due) out.push({ label: m[2]!.trim(), due });
      }
    }
  }
  return out;
}

/** The board date for a Deadline's name, if the wall has one ("History project" ~ "History project · due Jan 15"). */
function boardDateFor(label: string, dates: readonly BoardDate[]): BoardDate | undefined {
  const a = plainName(label).toLowerCase();
  return dates.find((d) => {
    const b = d.label.toLowerCase();
    return a === b || (a.length >= 4 && b.length >= 4 && (a.includes(b) || b.includes(a)));
  });
}

/**
 * A date the student gave stays theirs: a Deadline for something already on
 * the wall takes the wall's due date, whatever the model wrote (models misread
 * a start row as due, or move a date on a new plan).
 */
export function withBoardDates(plan: readonly Part[], board: readonly BoardSticky[], today: string): Part[] {
  const dates = boardDates(board, today);
  return plan.map((p) => {
    if (p.kind !== "deadline") return p;
    const d = boardDateFor(p.label, dates);
    if (!d || d.due === p.due) return p;
    return { ...p, due: d.due, doDate: isCalendarDate(p.doDate) && p.doDate < d.due ? p.doDate : "" };
  });
}

/**
 * The plan's dates, settled by code before anything is built: a date already
 * on the wall wins over the model's, a dated thing the student said and the
 * model dropped is added, last plan's "This week" dates carry over, and
 * whatever date nobody gave is marked unsure ("no date yet").
 */
export function settleDates(
  plan: readonly Part[],
  s: SessionState | null,
  board: readonly BoardSticky[],
  today: string,
): { plan: Part[]; unsure: Set<string> } {
  const dated = withBoardDates(plan, board, today);
  const all = [...dated, ...missedDeadlines(dated, s, today), ...boardDeadlines(dated, board, today)];
  return { plan: all, unsure: unsureDeadlines(all, s, board, today) };
}

/** Last plan's "This week" dates the new plan doesn't name, still to come: they carry over as Deadlines. */
export function boardDeadlines(plan: readonly Part[], board: readonly BoardSticky[], today: string): Part[] {
  const today_ = board.filter((x) => x.kind === "study" && x.plan?.part === "today");
  const named = plan.flatMap((p) => (p.kind === "deadline" ? [{ label: plainName(p.label), due: p.due }] : []));
  return boardDates(today_, today)
    .filter((d) => d.due >= today && !boardDateFor(d.label, named))
    .map((d) => ({ kind: "deadline" as const, label: d.label, due: d.due, doDate: "" }));
}

/** The student's old Board, as the model sees it: open items and notes to fold in. */
export function boardForPlanning(list: readonly BoardSticky[]): string {
  const study = list.filter((s) => s.kind === "study" && !s.temporary && s.text.trim());
  const events = list.filter((s) => s.kind === "countdown" && !s.temporary).flatMap((s) => s.countdown?.events ?? []);
  if (!study.length && !events.length) return "The student's board is empty.";
  const lines = [
    "The student's board before this plan. Fold what's still open into the plan (into the Primitive it fits, else Capture); the app clears the old stickies after, with an Undo. Facts, tables and examples aren't things to do: never turn them into Brain dump items.",
  ];
  const thisWeek = boardDates(
    list.filter((s) => s.kind === "study" && s.plan?.part === "today"),
    "2000-01-01",
  );
  if (events.length || thisWeek.length) {
    // A start row says both days, so its start is never read as the due date.
    const said = [
      ...events.map((e) =>
        e.due && e.due !== e.date ? `${plainName(e.label)}: start ${e.date}, due ${e.due}` : `${e.label} ${e.date || "(no date)"}`,
      ),
      ...thisWeek.map((d) => `${d.label} ${d.due}`),
    ];
    lines.push(`Their dates (the app keeps these by itself; don't repeat them as Deadlines, and never change one): ${said.join("; ")}`);
  }
  let budget = 3000;
  for (const s of study) {
    // The student's own come whole (a plain "essay due fri" is a Deadline);
    // a note the model wrote gives only its open to-dos, and is put away.
    const kept = isOwn(s) ? s.text.split("\n").filter((l) => !/^\s*([-*+]|\d+[.)])\s+\[[xX]\]/.test(l)) : openTodos(s.text);
    const open = kept.join("\n").trim().slice(0, 400);
    if (!open || budget <= 0) continue;
    budget -= open.length;
    lines.push(`- Sticky: ${JSON.stringify(open)}`);
  }
  return lines.join("\n");
}

const WEEKDAY = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export interface Context {
  /** The device's local date, YYYY-MM-DD. */
  today: string;
  timeZone: string;
  board: string;
}

/** The session's opening message: what code already knows. */
function opening(s: SessionState, c: Context): string {
  const [y, m, d] = c.today.split("-").map(Number);
  const weekday = WEEKDAY[new Date(Date.UTC(y!, m! - 1, d!)).getUTCDay()];
  const low = s.energy === "low";
  return [
    `Today is ${c.today} (${weekday}). Time zone: ${c.timeZone}.`,
    `Energy today: ${s.energy}.${low ? " Rough day is on: low-day caps." : ""}`,
    `Level: ${s.level}. Mode: ${s.mode}. Path: ${s.path}.`,
    `Step cap: each Step at most ${stepCap(s.level, low)} minutes${s.mode === "tap" ? ` (tap mode: at most ${low ? 10 : 15})` : ""}.`,
    `Turn limit: ${TURN_LIMIT[s.mode]} turns.`,
    ...(s.examples
      ? [`Typed examples: due soon ${JSON.stringify(s.examples.soon)}; before the semester ends ${JSON.stringify(s.examples.big)}.`]
      : []),
    c.board,
    "Write your first turn.",
  ].join("\n");
}

/** Notes code adds after an answer: a switch of path or mode, the last turn. */
function notesAfter(s: SessionState, before: Pick<SessionState, "path" | "mode">): string[] {
  const out: string[] = [];
  if (s.path !== before.path) out.push("Switch to the short path now: go straight to what's left of this week, then CheckToday.");
  if (s.mode !== before.mode)
    out.push(
      s.mode === "typed"
        ? "The student chose to type: use AskText for the work questions."
        : "The student wants buttons: use Ask with chips from now on.",
    );
  const asked = checksAsked(s);
  if (asked.today >= CHECK_LIMIT.today) out.push("No more CheckToday: write Done() next with the final plan.");
  if (asked.steps >= CHECK_LIMIT.steps) out.push("No more CheckSteps.");
  if (lastTurn(s)) out.push("This is the last turn: write Done() with your best full plan.");
  return out;
}

export interface Message {
  role: "user" | "assistant";
  content: string;
}

/** The whole conversation so far, for a stateless route. */
export function messagesFor(s: SessionState, c: Context): Message[] {
  const out: Message[] = [{ role: "user", content: opening(s, c) }];
  for (const e of s.exchanges) {
    out.push({ role: "assistant", content: unfence(e.turn).trim() });
    out.push({ role: "user", content: [answerText(e.answer), ...(e.notes ?? [])].join("\n") });
  }
  return out;
}

/**
 * Record an answer: the path and mode it leads to, and the notes the model
 * gets with it. `mode` is the student's own switch ("type the rest", "just
 * give me buttons"), if any.
 */
export function answer(s: SessionState, turn: string, a: Answer, mode?: Mode): SessionState {
  const before = { path: s.path, mode: s.mode };
  const next: SessionState = { ...s, mode: mode ?? s.mode, exchanges: [...s.exchanges, { turn, answer: a }] };
  next.path = pathAfter(next);
  const notes = notesAfter(next, before);
  if (notes.length) next.exchanges[next.exchanges.length - 1] = { turn, answer: a, notes };
  return next;
}

/** Words that say when: a weekday, a month, a day number, or "tomorrow", "next week"… */
const DATE_CUE =
  /\b(mon|tue|wed|thu|fri|sat|sun)[a-z]*\b|\b(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\b|\b\d{1,2}(st|nd|rd|th)?\b|\b(today|tonight|tomorrow|week|weekend|month|holidays?)\b/i;

/** What the student said to each question, lowercase: the question (it may name the thing) and the answer. */
function saidPairs(s: SessionState): { q: string; a: string }[] {
  return s.exchanges.map((e) => {
    const n = readTurn(e.turn).next;
    const q = n && (n.kind === "ask" || n.kind === "text") ? n.question.toLowerCase() : "";
    const a =
      e.answer.kind === "chips" ? [...e.answer.picked, e.answer.typed ?? ""].join(", ") : e.answer.kind === "text" ? e.answer.text : "";
    return { q, a: a.toLowerCase() };
  });
}

/** Everything the student said, as plain lowercase text. */
function saidText(s: SessionState): string {
  return saidPairs(s)
    .map((p) => p.a)
    .join(" \n ");
}

/**
 * Deadlines whose date the student never gave: no answer names both the thing
 * and a when, and it isn't a date from their old Board. Lowercased labels, so
 * the preview can show "date?" instead of a guess.
 */
export function unsureDeadlines(
  plan: readonly Part[],
  s: SessionState | null,
  board: readonly BoardSticky[],
  today = "2000-01-01",
): Set<string> {
  const pairs = s ? saidPairs(s) : [];
  const said = pairs.map((p) => p.a).join(" \n ");
  const dates = boardDates(board, today);
  // An old date the plan renamed ("Finals" → "Bio final") can be claimed by any
  // Deadline on that day; one already matched by name is that thing's alone.
  const matched = new Set(plan.flatMap((p) => (p.kind === "deadline" ? [boardDateFor(p.label, dates)] : [])).filter(Boolean));
  const oldDates = new Set(dates.filter((d) => !matched.has(d)).map((d) => d.due));
  const out = new Set<string>();
  for (const p of plan) {
    if (p.kind !== "deadline") continue;
    // A thing already on the old wall keeps the day it's due there; any other date is a guess.
    const label = p.label.toLowerCase();
    const same = boardDateFor(p.label, dates);
    if (same) {
      if (same.due !== p.due) out.add(label);
      continue;
    }
    // A date on the old wall for something else on the same day.
    if (oldDates.has(p.due)) continue;
    const words = p.label
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 4);
    // The answer that mentions it (a line or a comma-separated bit) also says when;
    // or it answers a question that names it ("When is the test?" "next week").
    // One clause per thing: "maths sheet on tuesday and a bio quiz" dates only the sheet.
    const bits = said.split(/[\n,;]+|\band\b/);
    const named = (t: string) => words.some((w) => t.includes(w));
    const given =
      bits.some((b) => named(b) && DATE_CUE.test(b)) ||
      pairs.some((p) => named(p.q) && (DATE_CUE.test(p.a) || parseWhen(p.a, today) !== null)) ||
      (words.length === 0 && DATE_CUE.test(said));
    if (!given) out.add(p.label.toLowerCase());
  }
  return out;
}

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
/** Month words as a student writes them, lowercased, for reading dates. */
export const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const iso = (d: Date) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;

/**
 * The date a few words name, from `today` (YYYY-MM-DD): "today", "tomorrow",
 * a weekday (the coming one; "tue" today means next Tuesday), or a month and
 * day ("jan 15", "15 jan", the next one to come). Null when there's none.
 */
export function parseWhen(text: string, today: string): string | null {
  const t = text.toLowerCase();
  const [y, m, d] = today.split("-").map(Number);
  const base = new Date(Date.UTC(y!, m! - 1, d!));
  const plus = (n: number) => iso(new Date(base.getTime() + n * 86_400_000));
  if (/\btoday\b|\btonight\b/.test(t)) return today;
  if (/\btomorrow\b/.test(t)) return plus(1);
  // "in 3 days", "in 2 weeks", "in a week"
  const inN = /\bin (a|an|one|two|three|four|\d{1,2}) (day|week)s?\b/.exec(t);
  if (inN) {
    const n = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4 }[inN[1] as "a"] ?? Number(inN[1]);
    return plus(n * (inN[2] === "week" ? 7 : 1));
  }
  // "this weekend" is the coming Saturday; "next weekend" the one after.
  if (/\b(this |the )?weekend\b/.test(t)) {
    const sat = (6 - base.getUTCDay() + 7) % 7 || 7;
    return plus(sat + (/\bnext weekend\b/.test(t) ? 7 : 0));
  }
  // "next week" (with no day named): a week from today.
  if (/\bnext week\b/.test(t) && !/\b(mon|tue|wed|thu|fri|sat|sun)/.test(t)) return plus(7);
  const md =
    /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b|\b(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/.exec(
      t,
    );
  if (md) {
    const month = MONTHS.indexOf((md[1] ?? md[4])!);
    const day = Number(md[2] ?? md[3]);
    for (const year of [y!, y! + 1]) {
      const c = new Date(Date.UTC(year, month, day));
      if (c.getUTCMonth() !== month) return null;
      if (c.getTime() >= base.getTime()) return iso(c);
    }
    return null;
  }
  const wd = WEEKDAYS.findIndex((w) => new RegExp(`\\b${w.slice(0, 3)}(${w.slice(3)})?\\b`).test(t));
  if (wd >= 0) {
    const n = (wd - base.getUTCDay() + 7) % 7 || 7;
    return plus(n);
  }
  return null;
}

const DATE_WORDS =
  /\b(due|by|on|is|this|next|the|tonight|today|tomorrow|(mon|tue|wed|thu|fri|sat|sun)[a-z]*|(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?|\d{1,2}(st|nd|rd|th)?)\b/gi;

/**
 * Dated things the student said that the plan has no Deadline for (the model
 * dropped them): each answer bit with a date and a name becomes a Deadline,
 * so code keeps every date the student gives.
 */
export function missedDeadlines(plan: readonly Part[], s: SessionState | null, today: string): Part[] {
  if (!s) return [];
  const have = plan.flatMap((p) => (p.kind === "deadline" ? [p.label.toLowerCase()] : []));
  const out: Part[] = [];
  for (const bit of saidText(s).split(/[\n,;]+|\band\b/)) {
    const due = parseWhen(bit, today);
    if (!due) continue;
    const label = bit.replace(DATE_WORDS, " ").replace(/\s+/g, " ").trim();
    const words = label.split(" ").filter((w) => w.length >= 4);
    if (!words.length) continue;
    if (have.some((h) => words.some((w) => h.includes(w)))) continue;
    out.push({ kind: "deadline", label: label[0]!.toUpperCase() + label.slice(1), due, doDate: "" });
    have.push(label.toLowerCase());
  }
  return out;
}
