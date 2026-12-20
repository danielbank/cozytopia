/**
 * Reading a model turn: OpenUI Lang text in, plain data out. Pure, so the
 * Planning pad, the tests and the eval all read turns the same way.
 *
 * Mid-stream the parser hands over what it has so far: a question shows once
 * its statement is complete, and the plan fills in part by part.
 */

import { createParser, type ElementNode } from "@openuidev/lang-core";
import { planningLibrary } from "./library";

export interface PlanStep {
  label: string;
  minutes: number;
}

export type Part =
  | { kind: "today"; must: PlanStep[]; ifTime: PlanStep[]; lowDay: string; payoff: string; tomorrow: string }
  | { kind: "deadline"; label: string; due: string; doDate: string }
  | { kind: "breakdown"; project: string; steps: PlanStep[] }
  | { kind: "focus"; task: string; next: string; lowDay: string }
  | { kind: "routine"; name: string; steps: string[]; lowDay: string }
  | { kind: "reference"; title: string; rows: { label: string; value: string }[] }
  | { kind: "capture"; items: string[] }
  | { kind: "reset" };

export type Next =
  | { kind: "ask"; question: string; chips: string[]; multi: boolean }
  | { kind: "text"; question: string; examples: string[] }
  | { kind: "check-today" }
  | { kind: "check-steps"; project: string }
  | { kind: "done" };

export interface ReadTurn {
  /** What the pad shows next; null until its statement is complete. */
  next: Next | null;
  /** The plan so far: every complete part. */
  plan: Part[];
  /** Problems worth retrying for (only meaningful once the stream has ended). */
  problems: string[];
}

const parser = createParser(planningLibrary.toJSONSchema());

const isNode = (v: unknown): v is ElementNode => !!v && typeof v === "object" && (v as ElementNode).type === "element";
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const strs = (v: unknown) => (Array.isArray(v) ? v.map(str).filter(Boolean) : []);
const nodes = (v: unknown) => (Array.isArray(v) ? v.filter(isNode).filter((n) => !n.partial) : []);

function steps(v: unknown): PlanStep[] {
  return nodes(v)
    .map((n) => ({ label: str(n.props.label), minutes: Number(n.props.minutes) }))
    .filter((s) => s.label)
    .map((s) => ({ label: s.label, minutes: Number.isFinite(s.minutes) && s.minutes > 0 ? Math.round(s.minutes) : 0 }));
}

function part(n: ElementNode): Part | null {
  const p = n.props;
  switch (n.typeName) {
    case "Today":
      return {
        kind: "today",
        must: steps(p.must),
        ifTime: steps(p.ifTime),
        lowDay: str(p.lowDay),
        payoff: str(p.payoff),
        tomorrow: str(p.tomorrow),
      };
    case "Deadline":
      return str(p.label) ? { kind: "deadline", label: str(p.label), due: str(p.due), doDate: str(p.doDate) } : null;
    case "Breakdown":
      return str(p.project) ? { kind: "breakdown", project: str(p.project), steps: steps(p.steps) } : null;
    case "FocusBlock":
      return { kind: "focus", task: str(p.task), next: str(p.next), lowDay: str(p.lowDay) };
    case "Routine":
      return str(p.name) ? { kind: "routine", name: str(p.name), steps: strs(p.steps), lowDay: str(p.lowDay) } : null;
    case "Reference":
      return {
        kind: "reference",
        title: str(p.title),
        rows: nodes(p.rows)
          .map((r) => ({ label: str(r.props.label), value: str(r.props.value) }))
          .filter((r) => r.label || r.value),
      };
    case "Capture":
      return { kind: "capture", items: strs(p.items) };
    case "WeeklyReset":
      return { kind: "reset" };
    default:
      return null;
  }
}

function next(n: ElementNode): Next | null {
  const p = n.props;
  switch (n.typeName) {
    case "Ask":
      return str(p.question) ? { kind: "ask", question: str(p.question), chips: strs(p.chips).slice(0, 4), multi: p.multi === true } : null;
    case "AskText":
      return str(p.question) ? { kind: "text", question: str(p.question), examples: strs(p.examples).slice(0, 3) } : null;
    case "CheckToday":
      return { kind: "check-today" };
    case "CheckSteps":
      return { kind: "check-steps", project: str(p.project) };
    case "Done":
      return { kind: "done" };
    default:
      return null;
  }
}

/**
 * Models sometimes wrap the program in a code fence, or say a sentence before
 * it (an apostrophe there would open a string); drop both.
 */
export function unfence(text: string): string {
  const bare = text.replace(/^\s*```[\w-]*\n?/i, "").replace(/```\s*$/, "");
  // Prose stops at the first statement (`root = …`, or any `name = …` written before it).
  if (!/^[ \t]*root\s*=/m.test(bare)) return bare;
  const first = /^[ \t]*[A-Za-z_]\w*\s*=/m.exec(bare)!;
  return bare.slice(first.index);
}

const NEXT_NAMES = new Set(["Ask", "AskText", "CheckToday", "CheckSteps", "Done"]);

/**
 * Models sometimes skip the Turn: `root = Done()` with the plan beside it, or
 * `root = System([...])`. Wrap such a root in a Turn so nothing is lost.
 */
function repairRoot(text: string): string {
  const m = /^(\s*)root\s*=\s*([A-Za-z_]\w*)\(/m.exec(text);
  if (!m || m[2] === "Turn") return text;
  const hasPlan = /^\s*plan\s*=\s*System\(/m.test(text);
  if (NEXT_NAMES.has(m[2]!)) {
    return text.replace(m[0], `${m[1]}root = Turn(turn_next${hasPlan ? ", plan" : ""})\n${m[1]}turn_next = ${m[2]}(`);
  }
  // A bare plan is the final one.
  if (m[2] === "System")
    return text.replace(m[0], `${m[1]}root = Turn(turn_next, turn_plan)\n${m[1]}turn_next = Done()\n${m[1]}turn_plan = System(`);
  return text;
}

export function readTurn(text: string, streaming = false): ReadTurn {
  if (!streaming) return readWhole(text);
  // Mid-stream, the statement still being written can make the whole program unreadable for a
  // moment, which would blink the question and the plan out and back on every new line. So also
  // read the text without its last statement, and keep whichever reading got further.
  const whole = readWhole(text, true);
  const start = lastStatement(text);
  if (start <= 0) return whole;
  const done = readWhole(text.slice(0, start), true);
  return { next: whole.next ?? done.next, plan: whole.plan.length >= done.plan.length ? whole.plan : done.plan, problems: whole.problems };
}

/** Where the last `name = …` statement starts, or -1. */
function lastStatement(text: string): number {
  let at = -1;
  for (const m of text.matchAll(/^[ \t]*[A-Za-z_]\w*\s*=/gm)) at = m.index;
  return at;
}

function readWhole(text: string, streaming = false): ReadTurn {
  const r = parser.parse(repairRoot(unfence(text)));
  const root = r.root;
  const problems: string[] = [];
  if (!root || root.typeName !== "Turn") problems.push(root ? `root is ${root.typeName}` : "no root");
  for (const e of r.meta.errors) problems.push(`${e.statementId ?? e.component}: ${e.message.split("\n")[0]}`);
  const n = root && isNode(root.props.next) && !root.props.next.partial ? next(root.props.next) : null;
  const plan =
    root && isNode(root.props.plan)
      ? nodes(root.props.plan.props.parts)
          .map(part)
          .filter((x): x is Part => x !== null)
      : [];
  if (!streaming && !n) problems.push("no next");
  return { next: n, plan, problems };
}

/** Which part of a plan this is, so a new plan's version of it can stand in for the old one. */
function partKey(p: Part): string {
  switch (p.kind) {
    case "deadline":
      return `deadline:${p.label.toLowerCase()}`;
    case "breakdown":
      return `breakdown:${p.project.toLowerCase()}`;
    case "routine":
      return `routine:${p.name.toLowerCase()}`;
    case "reference":
      return `reference:${p.title.toLowerCase()}`;
    default:
      return p.kind;
  }
}

/**
 * The plan to show while a new one streams in: the last plan, with each part swapped for its new
 * version as that arrives, and new parts added after. A part the new plan drops goes when the
 * turn ends, so nothing on the wall vanishes and comes back mid-stream.
 */
export function overlayPlan(last: readonly Part[], streamed: readonly Part[]): Part[] {
  const fresh = new Map(streamed.map((p) => [partKey(p), p]));
  const kept = last.map((p) => fresh.get(partKey(p)) ?? p);
  const had = new Set(last.map(partKey));
  return [...kept, ...streamed.filter((p) => !had.has(partKey(p)))];
}

/** The plan's Today, if it has one. */
export const todayOf = (plan: readonly Part[]) => plan.find((p): p is Extract<Part, { kind: "today" }> => p.kind === "today") ?? null;

/** The Breakdown for `project` (or the first one), if any. */
export function breakdownOf(plan: readonly Part[], project: string) {
  const all = plan.filter((p): p is Extract<Part, { kind: "breakdown" }> => p.kind === "breakdown");
  const key = project.toLowerCase();
  return (
    all.find((b) => b.project.toLowerCase() === key) ??
    all.find((b) => b.project.toLowerCase().includes(key) || key.includes(b.project.toLowerCase())) ??
    all[0] ??
    null
  );
}
