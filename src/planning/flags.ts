/**
 * Things in a plan the student never said: a due date they didn't give, or a
 * payoff they didn't name. The eval suite flags these on scripted students,
 * and the route records their kinds on each finished plan's span.
 */

import { parseWhen } from "./session";
import { todayOf, type Part } from "./turn";

/** What the student said, as short lowercase bits ("bio test", "fri"). */
export function toBits(answers: readonly string[]): string[] {
  return answers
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
export function givenDates(bits: readonly string[], boardDays: readonly string[], today: string): { days: Set<string>; months: Set<string> } {
  const days = new Set<string>(boardDays.filter(Boolean));
  const months = new Set<string>();
  for (const bit of bits) {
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

/** Things in a plan the student never said, as "date: …", "date in label: …" or "payoff: …". */
export function inventedFlags(plan: readonly Part[], bits: readonly string[], boardDays: readonly string[], today: string): string[] {
  const out: string[] = [];
  const { days, months } = givenDates(bits, boardDays, today);
  const said = bits.join(" ");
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

/** A flag's kind, without what it names: "date", "date in label" or "payoff". */
export const flagKind = (flag: string) => /^(date|date in label|payoff):/.exec(flag)?.[1] ?? flag;
