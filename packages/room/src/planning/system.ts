/**
 * From a plan to stickies: each Primitive the model named becomes its
 * Recipe's stickies, in the version for the student's Responsibility level,
 * capped, with a vetted why line, and placed by Zone. The model never writes
 * a why line, a cap or a position. Pure, so all of it is unit-tested.
 *
 * Recipes (one per Primitive before the freeze):
 *   Today      → a checklist: Musts, If there's time, this week's dated lines, the payoff
 *   Deadline   → one Countdown of the Soon and Later ones; a Now one is a dated line on Today
 *   Breakdown  → a checklist per project
 *   FocusBlock → a Timer, plus a one-line note (this block, next, stray thoughts)
 *   Routine    → a checklist with a low-day line
 *   Reference  → a table
 *   Capture    → the Brain dump checklist (always built; overflow lands here)
 *   Reset      → the weekly checklist (always built; code writes its steps)
 */

import type { PaperColor } from "../paper";
import { tiltFor } from "../paper";
import {
  addDays,
  cleanEvents,
  COUNTDOWN_LABEL_MAX,
  COUNTDOWN_MAX_EVENTS,
  dateText,
  daysUntil,
  isCalendarDate,
  makeCountdown,
  type CountdownEvent,
} from "../board/countdown";
import { makeTimer } from "../board/timer";
import {
  LEVEL_SAY,
  RESET_ROUGH,
  roughDayLead,
  soonOf,
  MAX_SIZE,
  MIN_SIZE,
  PLAN_LEVELS,
  clamp,
  newId,
  overlapArea,
  type BoardSticky,
  type PlanLevel,
  type PlanMeta,
  type PlanPart,
  type Rect,
} from "../board/model";
import type { Part, PlanStep } from "./turn";

/** How much the System carries for the student. */
export type Level = PlanLevel;
export const LEVELS = PLAN_LEVELS;

export type Zone = "doing" | "coming" | "keeping";

/** Caps, from the research (enforced here, whatever the model wrote). */
export const CAPS = {
  stickies: 8,
  capture: 12,
  must: 3,
  todayLines: 5,
  ifTime: 2,
  thisWeek: 3,
  breakdown: 7,
  countdownShown: 5,
  routines: 2,
  routineSteps: 6,
  referenceRows: 8,
} as const;

/** A step's length cap in minutes: 15 when the System carries more or on a low day, else 25. */
export const stepCap = (level: Level, lowDay: boolean) => (level === "Carried" || lowDay ? 15 : 25);

/** The Focus block's length: start short (research default 15); a low day offers 10. */
const focusMinutes = (level: Level) => (level === "Carried" ? 15 : level === "Shared" ? 20 : 25);
const LOW_DAY_FOCUS = 10;

/**
 * The why lines: one factual sentence on how it helps, never about the
 * student; options, not commands; no exclamation marks.
 */
export const WHY: Record<PlanPart, Record<Level, string>> = {
  today: {
    Carried: "A short list for today; everything else waits in Coming up.",
    Shared: "A short list for today; everything else waits in Coming up.",
    Owned: "Today's short list; everything else waits in Coming up.",
  },
  deadline: {
    Carried: "Each date is when to start, with the due date beside it, so nothing sneaks up.",
    Shared: "Start dates and due dates side by side leave time to spare.",
    Owned: "Due dates in one place; when to start is your call.",
  },
  breakdown: {
    Carried: "Big jobs feel lighter when the first step is tiny.",
    Shared: "The first steps are written; the blank lines are yours to fill.",
    Owned: "The first steps are written; the blank lines are yours to fill.",
  },
  focus: { Carried: "", Shared: "", Owned: "" },
  "focus-note": {
    Carried: "One task per block; a stray thought can wait in Loose ends.",
    Shared: "One task per block; a stray thought can wait in Loose ends.",
    Owned: "One task per block; a stray thought can wait in Loose ends.",
  },
  routine: {
    Carried: "A default for a moment that repeats, not a rule; on a rough day the short version is enough.",
    Shared: "A default for a moment that repeats, not a rule; on a rough day the short version is enough.",
    Owned: "A default for a moment that repeats, not a rule; on a rough day the short version is enough.",
  },
  reference: {
    Carried: "Written down once, so there's no guessing later.",
    Shared: "Written down once, so there's no guessing later.",
    Owned: "Written down once, so there's no guessing later.",
  },
  capture: {
    Carried: "A place to park loose thoughts; nothing here is a promise.",
    Shared: "A place to park loose thoughts; nothing here is a promise.",
    Owned: "A place to park loose thoughts; nothing here is a promise.",
  },
  reset: {
    Carried: "Once a week, a fresh start: sort the loose ends and pick what's next.",
    Shared: "Once a week, a fresh start: sort the loose ends and pick what's next.",
    Owned: "Once a week, a fresh start: sort the loose ends and pick what's next.",
  },
};

const RESET_STEPS = [
  "Sort the loose ends: onto Today, into Coming up, or let it go",
  "Look over Coming up and its start dates",
  "Pick next week's 1–3 must-dos",
  "Note one thing that worked",
  "Start fresh on Today and the routines",
];

const LOOK_OVER_PUT_AWAY = "Look over what was put away: bring it back, or let it go";

/** Where each kind of sticky goes: by when you reach for it. */
const ZONE: Record<PlanPart, Zone> = {
  today: "doing",
  focus: "doing",
  "focus-note": "doing",
  deadline: "coming",
  breakdown: "coming",
  capture: "keeping",
  reference: "keeping",
  routine: "keeping",
  reset: "keeping",
};

const COLOR: Record<PlanPart, PaperColor> = {
  today: "butter",
  focus: "sky",
  "focus-note": "lavender",
  deadline: "blush",
  breakdown: "peach",
  capture: "blush",
  reference: "sky",
  routine: "mint",
  reset: "mint",
};

export interface SystemInput {
  plan: readonly Part[];
  level: Level;
  /** The device's local date, YYYY-MM-DD. */
  today: string;
  /** A low day (low energy, or Rough day? on): low-day caps. */
  lowDay: boolean;
  /** Rough day? will be on when the System lands (default: `lowDay`), so Today and Routines start folded. */
  rough?: boolean;
  /** The Board before the System: its countdown events are merged in. */
  old?: readonly BoardSticky[];
  /**
   * The plans of the session's earlier turns, oldest first: a Must or If
   * there's time one of them had that isn't anywhere in this plan lands in
   * the Brain dump, so nothing the student had is lost.
   */
  earlier?: readonly (readonly Part[])[];
  /** "too much" at the Today check: drop If-there's-time and keep 1–2 Musts. */
  trimToday?: boolean;
  /**
   * Deadlines (lowercased labels) whose date the student never gave: they land
   * on Coming up with no date ("no date yet", editable), never under a guess.
   */
  unsure?: ReadonlySet<string>;
  /** How many notes are (or are about to be) put away: the Weekly reset asks to look them over. */
  putAway?: number;
}

export interface Planned {
  sticky: BoardSticky;
  zone: Zone;
}

/**
 * A label reduced to what names the thing: lowercase, no punctuation, no
 * "the/my/a/an", plurals made singular. Two labels with the same key are the
 * same thing ("maths sheet" = "Maths sheet.", but not "Maths worksheet").
 */
function thingKey(label: string): string {
  return label
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .split(/\s+/)
    .filter((w) => w && !["the", "my", "a", "an"].includes(w))
    .map((w) => (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w))
    .join(" ");
}

/** Every line of text a plan carries, grouped by part, for telling whether a thing is still in it. */
function planTexts(plan: readonly Part[]): string[][] {
  return plan.map((p) => {
    switch (p.kind) {
      case "today":
        return [...p.must, ...p.ifTime].map((s) => s.label).concat(p.payoff, p.tomorrow);
      case "deadline":
        return [p.label];
      case "breakdown":
        return [p.project, ...p.steps.map((s) => s.label)];
      case "focus":
        return [p.task, p.next];
      case "routine":
        return [p.name, ...p.steps];
      case "reference":
        return p.rows.flatMap((r) => [r.label, r.value]);
      case "capture":
        return p.items;
      case "reset":
        return [];
    }
  });
}

/**
 * What tells whether a thing is still somewhere in a plan: the near-exact keys
 * of every line (see thingKey), and each line's and each part's words, so a
 * Must the model reworded around the same words, or split into smaller steps
 * within one part, counts as kept, but words scattered across parts don't.
 */
function keptIn(groups: readonly (readonly string[])[]): (label: string) => boolean {
  const keyed = groups.map((g) => g.map(thingKey));
  const keys = new Set(keyed.flat());
  const wordSets = keyed.flatMap((g) => [...g.map((k) => new Set(k.split(" "))), new Set(g.flatMap((k) => k.split(" ")))]);
  return (label) => {
    const key = thingKey(label);
    if (keys.has(key)) return true;
    const words = key.split(" ").filter((w) => w.length >= 3 || /^\d+$/.test(w));
    return words.length > 0 && wordSets.some((set) => words.every((w) => set.has(w)));
  };
}

/**
 * An old Board's open checklist items the student wrote or kept: `item` as
 * written, `label` as it would read in the Brain dump (a Breakdown step keeps
 * its project's name). Not code's Reset steps or placeholders, and not a
 * Routine's steps (a default that repeats, not a thing to do once).
 */
function openItems(old: readonly BoardSticky[]): { item: string; label: string }[] {
  return old
    .filter((s) => s.kind === "study" && !s.temporary && s.plan?.part !== "reset" && s.plan?.part !== "routine")
    .flatMap((s) => {
      const heading = s.plan?.part === "breakdown" ? (/^#+\s*(.+)$/m.exec(s.text)?.[1]?.trim() ?? "") : "";
      return s.text.split("\n").flatMap((l) => {
        const m = /^\s*[-*+]\s+\[ \]\s+(.*)$/.exec(l);
        const item = m ? m[1]!.replace(/\s+·\s+\d+\s*min$/, "").trim() : "";
        return item && item !== "…" && item !== PICK_ONE && item !== "Pick one thing from the Brain dump"
          ? [{ item, label: heading ? `${heading}: ${item}` : item }]
          : [];
      });
    });
}

/** A label without a guess tucked into it by the model: "Essay (due Jan 8)" → "Essay". */
const withoutDue = (label: string) => label.replace(/\s*\((?:due|by)[^)]*\)\s*/gi, " ").trim();

/**
 * The student's words for the System: Loose ends (the Brain dump), Once a
 * week (the Weekly reset) and must-dos (Musts). The glossary's names stay in
 * code; anything the model writes onto the wall passes through this.
 */
export const plainWords = (t: string) =>
  t
    .replace(/\bMusts\b/g, "must-dos")
    .replace(/\bMust\b/g, "must-do")
    .replace(/\bthe Brain dump\b/gi, "Loose ends")
    .replace(/\bBrain dump\b/gi, "Loose ends")
    .replace(/\bthe Weekly reset\b/gi, "Once a week")
    .replace(/\bWeekly reset\b/gi, "Once a week");

/** Today's line when it has no must-do of its own. */
const PICK_ONE = "Pick one thing from Loose ends";

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();
const md = (s: string) =>
  oneLine(s)
    .replace(/^([-*+]|\d+[.)])\s+/, "")
    .replace(/\[( |x|X)\]\s*/g, "");
const stepLine = (s: PlanStep) => `- [ ] ${md(s.label)}${s.minutes ? ` · ${s.minutes} min` : ""}`;

/** Whole days from today that still count as this week (Now). */
const NOW_DAYS = 6;

/** Now (this week) when it's due within NOW_DAYS; Soon/Later otherwise. */
export const isNow = (due: string, today: string) => isCalendarDate(due) && daysUntil(due, today) <= NOW_DAYS;

/** A do-date at least 2 days before the due date, never before today. */
export function doDateFor(due: string, doDate: string, today: string): string {
  if (!isCalendarDate(due)) return "";
  const latest = addDays(due, -2);
  let d = isCalendarDate(doDate) && daysUntil(latest, doDate) >= 0 ? doDate : addDays(due, daysUntil(due, today) > 14 ? -7 : -2);
  if (daysUntil(d, today) < 0) d = today;
  return d;
}

const clip = (s: string) => (s.length > COUNTDOWN_LABEL_MAX ? `${s.slice(0, COUNTDOWN_LABEL_MAX - 1)}…` : s);

/**
 * Something to go to, not to work on (a party, a trip, a match): it has a
 * day, not a due date or a day to start. Work words win ("trip report").
 */
const EVENT =
  /\b(party|birthday|trip|holiday|vacation|concert|show|match|game|wedding|visit|dinner|sleepover|festival|recital|tournament)s?\b/i;
const WORK =
  /\b(report|essay|project|homework|worksheet|sheet|test|quiz|exam|assignment|presentation|revision|revise|study|reading|practice|form)\b/i;
const isEvent = (label: string) => EVENT.test(label) && !WORK.test(label);

/** A Deadline's Countdown events, in the level's version. */
export function deadlineEvents(label: string, due: string, doDate: string, level: Level, today: string): CountdownEvent[] {
  const start = doDateFor(due, doDate, today);
  if (level === "Owned" || !start || start === due || isEvent(label)) return [{ label: clip(label), date: due }];
  // One line per thing: its name and due date in the label, the day to start as the event's date.
  // A start row keeps its due date too, so a later plan never reads the start day as due.
  if (level === "Carried") return [{ label: clip(`${label} · due ${dateText(due, false)}`), date: start, due }];
  return [
    { label: clip(`Start ${label}`), date: start, due },
    { label: clip(`${label} due`), date: due },
  ];
}

/**
 * A starting height close to what the sticky renders at, so placement keeps
 * them apart once they land (they grow to fit after): each markdown line as
 * it wraps on a 230px sticky, then its footer (why line, Today's tomorrow
 * line and Rough day switch, the Weekly reset's level line). Measured in
 * Chrome: about 30 characters a body line at 20px, 36 a footer line at 16px.
 */
const lines = (s: string, perLine: number) => Math.max(1, Math.ceil(s.length / perLine));
function heightFor(text: string, part: PlanPart, plan: Partial<PlanMeta>, rough: boolean): number {
  // On a rough day Today and a Routine fold their list behind the Rough day block and a "Show the full…" button.
  // Once a week folds too, behind its own line; Today's fold also shows what's due soon.
  const lowDay = plan.lowDay ?? (part === "reset" ? RESET_ROUGH : "");
  const lead = rough && lowDay && (part === "today" || part === "routine" || part === "reset") ? roughDayLead(text, lowDay) : null;
  const soon = part === "today" ? soonOf(text) : null;
  const body = lead
    ? 56 +
      ("task" in lead
        ? 18 + lines(lead.task.text.replace(/^\s*[-*+]\s+\[[ xX]\]\s*/, ""), 28) * 20 + 12
        : lines(`Rough day: ${lead.say}`, 30) * 18 + 12) +
      (soon ? lines(`Coming up: ${soon}`, 32) * 17 : 0) +
      30
    : text.split("\n").reduce((h, l) => {
        const t = l
          .replace(/^#+\s*/, "")
          .replace(/^\s*[-*+]\s+(\[[ xX]\]\s*)?/, "")
          .replace(/\*+/g, "")
          .trim();
        if (!t) return h + 8;
        return h + (/^#/.test(l) ? 26 : lines(t, 30) * 20);
      }, 56);
  const foot = (s: string) => lines(s, 36) * 16 + 7;
  const footer =
    (plan.why ? foot(plan.why) : 0) +
    (part === "today" ? (plan.tomorrow ? foot(`Tomorrow, first: ${plan.tomorrow}`) : 0) + 34 : 0) +
    (part === "reset" && plan.level ? foot(`Your plan: ${LEVEL_SAY[plan.level]} · Plan again`) : 0);
  return clamp(body + footer, MIN_SIZE, Math.min(MAX_SIZE, 400));
}

function sticky(
  part: PlanPart,
  text: string,
  level: Level,
  extra: Omit<Partial<BoardSticky>, "plan"> & { plan?: Partial<PlanMeta> } = {},
  rough = false,
): Planned {
  const id = newId();
  const why = WHY[part][level];
  const { plan, ...rest } = extra;
  return {
    zone: ZONE[part],
    sticky: {
      id,
      kind: "study",
      origin: "model",
      text,
      color: COLOR[part],
      x: 30,
      y: 25,
      w: 230,
      h: heightFor(text, part, { ...(why ? { why } : {}), ...plan }, rough),
      rotation: Math.round(tiltFor(id) * 4) / 10,
      ...rest,
      plan: { part, ...(why ? { why } : {}), ...plan },
    },
  };
}

/**
 * The System's stickies, in priority order (what's dropped first comes last),
 * capped at CAPS.stickies. Whatever doesn't fit lands in the Brain dump.
 */
export function buildSystem(input: SystemInput): Planned[] {
  const { plan, level, today, lowDay } = input;
  const rough = input.rough ?? lowDay;
  const cap = stepCap(level, lowDay);
  const capture: string[] = [];
  const overflow = (s: string) => {
    if (s.trim()) capture.push(md(s));
  };
  const fit = (steps: readonly PlanStep[]) => steps.map((s) => ({ ...s, minutes: s.minutes ? Math.min(s.minutes, cap) : 0 }));

  // --- Deadlines: Now ones are dated lines on Today; Soon and Later ones go on one Countdown.
  const guessed = (d: Extract<Part, { kind: "deadline" }>) => !isCalendarDate(d.due) || !!input.unsure?.has(d.label.toLowerCase());
  const deadlines = plan.filter((p): p is Extract<Part, { kind: "deadline" }> => p.kind === "deadline" && !guessed(p));
  // A date nobody gave goes up without one (models also tuck guesses into labels: "Essay (due Jan 8)").
  const undated = plan
    .filter((p): p is Extract<Part, { kind: "deadline" }> => p.kind === "deadline" && guessed(p))
    .map((d) => ({ label: clip(md(withoutDue(d.label))), date: "" }));
  const nowLines = deadlines
    .filter((d) => isNow(d.due, today))
    .sort((a, b) => daysUntil(a.due, today) - daysUntil(b.due, today))
    .map((d) => `- ${dateText(d.due, true)} · ${md(d.label)}`);
  for (const l of nowLines.slice(CAPS.thisWeek)) overflow(l.slice(2));
  // The old Board's countdown events (still to come) merge in; the nearest 8 fit.
  // An old date the model already wrote as a Deadline isn't listed twice.
  const named = deadlines.map((d) => d.label.toLowerCase());
  const oldEvents = (input.old ?? [])
    .filter((s) => s.kind === "countdown")
    .flatMap((s) => s.countdown?.events ?? [])
    // Named the same (an old label can carry extras: "Start Bio final (due Jan 20)"), whatever the date.
    .filter(
      (e) =>
        (!e.date || daysUntil(e.date, today) >= 0) &&
        !named.some((n) => n === e.label.toLowerCase() || n.includes(e.label.toLowerCase()) || e.label.toLowerCase().includes(n)),
    );
  const later = deadlines.filter((d) => !isNow(d.due, today)).flatMap((d) => deadlineEvents(d.label, d.due, d.doDate, level, today));
  const byDate = [...later, ...oldEvents, ...undated].sort((a, b) => (a.date || "9999").localeCompare(b.date || "9999"));
  const events = cleanEvents(byDate);
  for (const e of cleanEvents(byDate.slice(COUNTDOWN_MAX_EVENTS)).filter(
    (e) => !events.some((k) => k.date === e.date && k.label.toLowerCase() === e.label.toLowerCase()),
  )) {
    overflow(`${e.label}${e.date ? ` · ${dateText(e.date, false)}` : ""}`);
  }

  // --- Today
  const t = plan.find((p): p is Extract<Part, { kind: "today" }> => p.kind === "today");
  const mustCap = input.trimToday ? 2 : CAPS.must;
  const must = fit(t?.must ?? []).slice(0, mustCap);
  for (const s of (t?.must ?? []).slice(mustCap)) overflow(s.label);
  const ifTimeCap = input.trimToday ? 0 : Math.min(CAPS.ifTime, CAPS.todayLines - must.length);
  const ifTime = fit(t?.ifTime ?? []).slice(0, ifTimeCap);
  for (const s of (t?.ifTime ?? []).slice(ifTimeCap)) overflow(s.label);
  const todayText = [
    "## Today",
    ...(must.length ? must.map(stepLine) : [`- [ ] ${PICK_ONE} · 10 min`]),
    ...(ifTime.length ? ["", "*If there's time*", ...ifTime.map(stepLine)] : []),
    ...(nowLines.length ? ["", "**This week**", ...nowLines.slice(0, CAPS.thisWeek)] : []),
    ...(t?.payoff ? ["", `*After the must-dos: ${plainWords(oneLine(t.payoff))}*`] : []),
  ].join("\n");
  const out: Planned[] = [
    sticky(
      "today",
      todayText,
      level,
      {
        plan: {
          lowDay: plainWords(oneLine(t?.lowDay || "Only the first must-do")),
          ...(t?.tomorrow ? { tomorrow: plainWords(oneLine(t.tomorrow)) } : {}),
        },
      },
      rough,
    ),
  ];

  const countdown = events.length
    ? [sticky("deadline", "Dates", level, { kind: "countdown", countdown: makeCountdown(events), h: 220 })]
    : [];

  const breakdowns = plan.filter((p): p is Extract<Part, { kind: "breakdown" }> => p.kind === "breakdown");
  const breakdownStickies = breakdowns.map((b) => {
    const steps = fit(b.steps);
    const shown = steps.slice(0, CAPS.breakdown);
    for (const s of steps.slice(CAPS.breakdown)) overflow(`${b.project}: ${s.label}`);
    const written = level === "Carried" ? shown : shown.slice(0, 2);
    const blanks = Math.max(0, shown.length - written.length);
    const text = [`## ${md(b.project)}`, ...written.map(stepLine), ...Array.from({ length: blanks }, () => "- [ ] …")].join("\n");
    return sticky("breakdown", text, level);
  });

  const f = plan.find((p): p is Extract<Part, { kind: "focus" }> => p.kind === "focus");
  const focus: Planned[] = [];
  if (f) {
    const minutes = focusMinutes(level);
    const timer = sticky("focus", "Focus block", level, {
      kind: "timer",
      color: "sky",
      h: 200,
      timer: makeTimer(lowDay ? LOW_DAY_FOCUS : minutes),
      plan: { minutes },
    });
    delete timer.sticky.plan!.why;
    const note = sticky(
      "focus-note",
      [
        `**This block:** ${md(plainWords(f.task || "the first must-do on Today"))}`,
        `**Next:** ${md(plainWords(f.next || "a 5 minute break"))}`,
        "Stray thoughts → Loose ends",
      ].join("\n\n"),
      level,
      { plan: { lowDay: plainWords(oneLine(f.lowDay || `${LOW_DAY_FOCUS} minutes is enough today`)) } },
    );
    focus.push(timer, note);
  }

  const routines = plan
    .filter((p): p is Extract<Part, { kind: "routine" }> => p.kind === "routine")
    .slice(0, CAPS.routines)
    .map((r) => {
      for (const s of r.steps.slice(CAPS.routineSteps)) overflow(`${r.name}: ${s}`);
      const text = [`## ${md(r.name)}`, ...r.steps.slice(0, CAPS.routineSteps).map((s) => `- [ ] ${md(s)}`)].join("\n");
      return sticky("routine", text, level, { plan: { lowDay: plainWords(oneLine(r.lowDay || "Only the first step")) } }, rough);
    });

  const ref = plan.find((p): p is Extract<Part, { kind: "reference" }> => p.kind === "reference" && p.rows.length > 0);
  const reference = ref
    ? [
        sticky(
          "reference",
          [
            `## ${md(ref.title || "Where things are")}`,
            "",
            "| | |",
            "|---|---|",
            ...ref.rows.slice(0, CAPS.referenceRows).map((r) => `| ${r.label.replace(/\|/g, "/")} | ${r.value.replace(/\|/g, "/")} |`),
          ].join("\n"),
          level,
        ),
      ]
    : [];

  // Priority: Today, the Brain dump and Reset always; then Coming up, the first
  // Breakdown, the Focus block (its timer and note together), the first
  // Routine, then the rest. Whatever is over the cap goes to the Brain dump.
  const units: Planned[][] = [
    ...countdown.map((x) => [x]),
    ...breakdownStickies.slice(0, 1).map((x) => [x]),
    ...(focus.length ? [focus] : []),
    ...routines.slice(0, 1).map((x) => [x]),
    ...breakdownStickies.slice(1, 2).map((x) => [x]),
    ...reference.map((x) => [x]),
    ...routines.slice(1).map((x) => [x]),
    ...breakdownStickies.slice(2).map((x) => [x]),
  ];
  let room = CAPS.stickies - 3; // Today, the Brain dump, Reset
  for (const unit of units) {
    if (unit.length <= room) {
      out.push(...unit);
      room -= unit.length;
    } else {
      for (const p of unit) {
        if (p.sticky.kind === "countdown")
          for (const e of p.sticky.countdown?.events ?? []) overflow(`${e.label}${e.date ? ` · ${dateText(e.date, false)}` : ""}`);
        else if (p.sticky.kind === "study" && p.sticky.plan?.part !== "focus-note")
          overflow(p.sticky.text.split("\n")[0]!.replace(/^#+\s*/, ""));
      }
    }
  }

  // --- The Brain dump (Capture) and Reset
  // Every Capture the model wrote (it sometimes writes more than one), then the overflow.
  // A due thing has one home, Dates; the Brain dump keeps only what isn't due.
  const due = new Set(plan.flatMap((p) => (p.kind === "deadline" ? [thingKey(withoutDue(p.label))] : [])));
  const captured = plan.flatMap((p) => (p.kind === "capture" ? p.items : [])).filter((x) => !due.has(thingKey(x)));
  // Nothing the student had is lost: a Today item an earlier turn dropped, or
  // an open item on the old Board (it clears on build), not anywhere in the plan.
  // After the overflow, so the cap never pushes this plan's own things off.
  const kept = keptIn([...planTexts(plan), capture]);
  const rescued = [
    ...(input.earlier ?? []).flatMap((e) =>
      e.flatMap((p) => (p.kind === "today" ? [...p.must, ...p.ifTime].map((s) => ({ item: s.label, label: s.label })) : [])),
    ),
    ...openItems(input.old ?? []),
  ]
    .filter((x) => !kept(md(x.item)))
    .map((x) => md(x.label));
  const seen = new Set<string>();
  const items = [...captured.map(md), ...capture, ...rescued].filter((x) => {
    const key = thingKey(x);
    if (!x || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const captureText = ["## Loose ends", ...items.slice(0, CAPS.capture).map((x) => `- [ ] ${x}`)].join("\n");
  out.push(sticky("capture", captureText, level));
  // The Reset keeps the level for its foot line ("Your plan: Let's share it · Plan again").
  // Put-away notes are sorted like the Brain dump, right after it.
  const resetSteps = input.putAway ? [RESET_STEPS[0]!, LOOK_OVER_PUT_AWAY, ...RESET_STEPS.slice(1)] : RESET_STEPS;
  out.push(sticky("reset", ["## Once a week", ...resetSteps.map((s) => `- [ ] ${s}`)].join("\n"), level, { plan: { level } }, rough));
  return out.map((p) => ({ ...p, sticky: { ...p.sticky, plan: { ...p.sticky.plan!, day: today } } }));
}

// --- Layout ------------------------------------------------------------------

/** Each Zone's preferred band, in % of the Board's width. */
const ZONE_X: Record<Zone, [number, number][]> = {
  doing: [[18, 46]],
  coming: [[52, 80]],
  keeping: [
    [82, 96],
    [2, 16],
  ],
};

/** Space kept between the System's stickies as they're placed, in px. */
const GAP_PX = 10;

/**
 * Place the System's stickies by Zone: Doing centre-left, Coming up on the
 * right, Keeping at the edges. Each takes the spot in its Zone that overlaps
 * what's placed (and `keep`, e.g. the request slip) the least, avoiding the
 * window glass and page chrome through `avoid`. Positions are in % of the Board.
 */
export function placeInZones(
  planned: readonly Planned[],
  boardW: number,
  boardH: number,
  opts: { keep?: readonly Rect[]; avoid?: (r: Rect) => number; band?: Band } = {},
): BoardSticky[] {
  // Narrow screens: no room for three Zones side by side, so the System fans
  // down in two columns in Zone order, each sticky's heading left showing.
  if (boardW < 700) return fanOut(planned, boardW, boardH, opts.band);
  const placed: Rect[] = [...(opts.keep ?? [])];
  const out: BoardSticky[] = [];
  for (const { sticky: s, zone } of planned) {
    const w = (Math.min(s.w, boardW * 0.9) / boardW) * 100;
    const h = (Math.min(s.h, boardH * 0.9) / boardH) * 100;
    let best = { x: 30, y: 20 },
      bestScore = Infinity;
    for (let y = 9; y + h <= 99; y += 3) {
      for (let x = 1; x + w <= 99; x += 2) {
        const r = { x, y, w, h };
        const away = Math.min(...ZONE_X[zone].map(([lo, hi]) => (x + w / 2 < lo ? lo - (x + w / 2) : x + w / 2 > hi ? x + w / 2 - hi : 0)));
        // Any overlap loses to a clear spot (crowded screens still get the least);
        // then the glass and chrome; then the Zone; then a gentle pull to the top.
        const hit = placed.reduce((sum, p) => {
          const o = overlapArea(r, p);
          return sum + (o > 0 ? 500 + o * 4 : 0);
        }, 0);
        const score = hit + (opts.avoid?.(r) ?? 0) * 2 + away * 6 + y * 0.5;
        if (score < bestScore - 1e-9) {
          best = { x, y };
          bestScore = score;
        }
      }
    }
    // A small gap around each placed sticky: tilted, they render a few px wider than planned.
    const gx = (GAP_PX / boardW) * 100,
      gy = (GAP_PX / boardH) * 100;
    placed.push({ x: best.x - gx, y: best.y - gy, w: w + 2 * gx, h: h + 2 * gy });
    out.push({ ...s, x: best.x, y: best.y });
  }
  return out;
}

/** The free stretch of the Board between the page's top chrome and its bottom chrome, in % of its height. */
export type Band = { top: number; bottom: number };

/** The narrow layout: two columns, half the Board wide each, overlapping just below each heading, inside `band`. */
function fanOut(planned: readonly Planned[], boardW: number, boardH: number, band: Band = { top: 9, bottom: 92 }): BoardSticky[] {
  const order: Zone[] = ["doing", "coming", "keeping"];
  const sorted = [...planned].sort((a, b) => order.indexOf(a.zone) - order.indexOf(b.zone));
  const w = Math.max(MIN_SIZE, Math.min(230, Math.floor(boardW * 0.47)));
  const perColumn = Math.ceil(sorted.length / 2);
  const { top, bottom } = band;
  // Each sticky shows at least its heading (about 64px) above the next one.
  const step = Math.max((64 / boardH) * 100, (bottom - top - (200 / boardH) * 100) / Math.max(1, perColumn - 1));
  return sorted.map(({ sticky: s }, i) => {
    const col = i < perColumn ? 0 : 1;
    const row = col === 0 ? i : i - perColumn;
    return { ...s, w, x: col === 0 ? 1.5 : 51, y: Math.min(bottom - 10, top + row * step), rotation: s.rotation / 2 };
  });
}
