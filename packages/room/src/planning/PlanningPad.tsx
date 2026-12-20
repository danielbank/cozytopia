"use client";

/**
 * The Planning pad: the Planning session, one question sticky at a time.
 *
 *   - Energy first and the level sticky second are code's own questions; the
 *     model asks the rest (one turn each, streamed), until today is clear.
 *   - Each answered sticky curls away (a fade with reduced motion) onto the
 *     answered stack beside the pad; tapping one goes back to change it.
 *   - The plan so far fills in by Zone beside the pad, so progress is the plan.
 *   - Then "How much should your plan carry?" (the score pre-selected), and a
 *     room to work in. Building is the caller's (`onBuilt`).
 *
 * The conversation lives in sessionStorage, so a refresh doesn't lose it, and
 * is dropped once the plan is built.
 */

import { useEffect, useEffectEvent, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { PHONE, REDUCED_MOTION_QUERY, useReducedMotion } from "../media";
import { Paper, STICKY_CSS } from "../Sticky";
import { PAPER, paperStyle, tiltFor, type PaperColor } from "../paper";
import { boardStore } from "../board/store";
import { putAwayStore } from "../board/putAway";
import { dateText } from "../board/countdown";
import { LEVEL_SAY, roughDayLead } from "../board/model";
import {
  ENERGY,
  TURN_LIMIT,
  LEVEL_CHIPS,
  LEVEL_MEANS,
  LEVEL_ROWS,
  settleDates,
  STEPS_CHECK,
  TODAY_CHECK,
  trimmedToday,
  type Answer,
  type Energy,
  type LevelAnswer,
} from "./session";
import { putAwayOf } from "./putAway";
import { buildSystem, LEVELS, plainWords, type Level, type Planned, type Zone } from "./system";
import { breakdownOf, readTurn, todayOf, type Next, type Part } from "./turn";
import { clipPath, flapPart, foldAt, keptPart } from "../peel";
import { RECORDED_SCENES } from "../scenes";
import { useModal } from "../modal";
import { isResting } from "../resting";
import {
  forgetPlanning,
  lastChoice,
  rememberChoice,
  usePlanningSession,
  type LastChoice,
  type PlanningSession,
  type Saved,
} from "./usePlanningSession";

const PRIVACY =
  "What you type goes to an AI to make your plan. It isn't kept. Don't type your name, passwords or private stuff. Your plan stays on this device.";

export interface BuiltPlan {
  planned: Planned[];
  /** A quick scene to play first (from the Welcome pad), or null to stay in the room you're in. */
  sceneId: string | null;
  /** Low energy: Rough day? goes on for today. */
  rough: boolean;
  level: Level;
}

// --- Shared bits ---------------------------------------------------------------

function usePadSize() {
  const [size, setSize] = useState({ w: 380, h: 440 });
  useEffect(() => {
    const measure = () => {
      const room = window.innerWidth >= 900 ? window.innerWidth * 0.4 : window.innerWidth - 32;
      const w = Math.round(Math.min(400, room));
      // Tall enough for a check or the room list, not so tall a short question floats in blank paper.
      // A phone is narrow but tall: a taller sheet there fits a whole question without scrolling.
      const tall = window.matchMedia(PHONE).matches
        ? Math.min(w * 1.35, window.innerHeight * 0.66)
        : Math.min(w * 1.02, window.innerHeight * 0.7);
      setSize({ w, h: Math.round(Math.max(320, tall)) });
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);
  return size;
}

const FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-black/50";
const CHIP = `rounded-full px-3 py-1.5 text-sm ring-1 ring-black/15 transition hover:bg-black/5 pointer-coarse:min-h-11 ${FOCUS}`;
const CHIP_ON = "bg-black/80 text-amber-50 ring-black/80 hover:bg-black/70";
/** The exits (skip this one, I don't know, build my plan now): quieter than the answers, still easy to read. */
const QUIET = `rounded px-1.5 py-0.5 text-sm font-semibold opacity-85 hover:opacity-100 hover:underline focus-visible:opacity-100 pointer-coarse:min-h-11 ${FOCUS}`;
/**
 * An answer's row with its Next: it sticks to the bottom of the sheet's scrolling body, on the
 * sheet's own paper, so Next is in reach however long the answer gets (a soft fade above it says
 * there's more underneath).
 */
const GO_ROW = "pad-go sticky bottom-0 z-10 bg-[var(--sheet-bg)] pt-1.5 shadow-[0_-12px_10px_-6px_var(--sheet-bg)]";
const GO = `self-end rounded-full bg-stone-900 px-4 py-1.5 text-sm font-semibold text-amber-50 transition hover:bg-stone-700 disabled:opacity-35 ${FOCUS}`;

const COLORS: PaperColor[] = ["butter", "sky", "mint", "peach", "lavender", "blush"];

/** What the stack shows for an answer. */
function answerShown(a: Answer): string {
  switch (a.kind) {
    case "chips": {
      const typed = a.typed?.toLowerCase() ?? "";
      const picked = a.picked.filter((c) => !typed.includes(c.toLowerCase()));
      return [...picked, ...(a.typed ? [a.typed] : [])].join(", ") || "skipped";
    }
    case "text":
      return a.text;
    case "skip":
      return "skipped";
    case "idk":
      return "I don't know";
    case "check":
      return a.choice;
    case "buttons":
    case "build-now":
      return "";
  }
}

function questionOf(n: Next | null, plan: readonly Part[]): string {
  if (!n) return "…";
  switch (n.kind) {
    case "ask":
    case "text":
      // The box already says "write it any way"; the question needn't.
      return (
        n.question
          .replace(/[.?!,;:]?\s*(write|type) it (any|however) (way )?you (like|want)\.?$|[.?!,;:]?\s*(write|type) it any way\.?$/i, (m) =>
            m.trim().startsWith("?") ? "?" : "",
          )
          .trim() || n.question
      );
    case "check-today":
      return "Does today look doable?";
    case "check-steps":
      return `${breakdownOf(plan, n.project)?.project ?? n.project}: does this look doable?`;
    case "done":
      return "That's the plan";
  }
}

// --- The question bodies -----------------------------------------------------------

function Chips({
  chips,
  multi,
  onAnswer,
  allowTyping,
  initial,
}: {
  chips: string[];
  multi: boolean;
  onAnswer: (a: Answer) => void;
  allowTyping: boolean;
  initial?: Answer | null;
}) {
  // Back on a question answered before: start from that answer (worked out once, on mount).
  const [picked, setPicked] = useState<string[]>(() => {
    if (initial?.kind !== "chips") return [];
    const offered = new Set(chips);
    return initial.picked.filter((c) => offered.has(c));
  });
  const before = initial?.kind === "chips" ? (initial.typed ?? "") : initial?.kind === "text" ? initial.text : "";
  const [typing, setTyping] = useState(!!before);
  const [text, setText] = useState(before);
  const ruleOut = (c: string) => /^(nope|no|none|nothing( big)?|not really)$/i.test(c);
  // "ends mid-Jan" and "ends late Jan" answer the same thing: picking one drops the other.
  const endsChip = (c: string) => /^ends\b/i.test(c);
  const toggle = (c: string) => {
    // One pick sends at once, with anything typed alongside it.
    if (!multi) return onAnswer({ kind: "chips", picked: [c], ...(text.trim() ? { typed: text.trim() } : {}) });
    // "nothing big" answers at once on its own; with other picks it replaces them and waits for Next.
    if (ruleOut(c)) {
      if (!picked.length && !text.trim()) return onAnswer({ kind: "chips", picked: [c] });
      return setPicked([c]);
    }
    setPicked((p) => (p.includes(c) ? p.filter((x) => x !== c) : [...p.filter((x) => !ruleOut(x) && !(endsChip(c) && endsChip(x))), c]));
  };
  const send = () => {
    if (picked.length || text.trim()) onAnswer({ kind: "chips", picked, ...(text.trim() ? { typed: text.trim() } : {}) });
  };
  const on = new Set(picked);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-1.5">
        {chips.map((c) => (
          <button
            key={c}
            type="button"
            className={`${CHIP} ${on.has(c) ? CHIP_ON : ""}`}
            aria-pressed={multi ? on.has(c) : undefined}
            onClick={() => toggle(c)}
          >
            {multi && on.has(c) ? "✓ " : ""}
            {c}
          </button>
        ))}
        {allowTyping ? (
          <button
            type="button"
            className={`${CHIP} border border-dashed border-black/30 ring-0`}
            aria-expanded={typing}
            onClick={() => setTyping((t) => !t)}
          >
            ✎ type my own
          </button>
        ) : null}
      </div>
      {typing ? (
        <textarea
          autoFocus
          rows={2}
          value={text}
          maxLength={600}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            // Enter sends (as on the Welcome pad); Shift+Enter starts a new line.
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              send();
            }
          }}
          aria-label="Your own answer. Enter sends, Shift+Enter starts a new line."
          className="w-full resize-y rounded-md bg-white/60 px-2 py-1.5 text-sm ring-1 ring-black/15 focus:outline-none focus-visible:ring-2 focus-visible:ring-black/40"
          placeholder="In your own words…"
        />
      ) : null}
      {multi || text.trim() ? (
        <div className={`flex items-center justify-between gap-2 ${GO_ROW}`}>
          {multi ? <span className="text-[12px] opacity-80">Pick any, then Next</span> : <span />}
          <button type="button" className={GO} disabled={!picked.length && !text.trim()} onClick={send}>
            Next
          </button>
        </div>
      ) : null}
    </div>
  );
}

function TextQuestion({ examples, onAnswer, initial }: { examples: string[]; onAnswer: (a: Answer) => void; initial?: Answer | null }) {
  const [text, setText] = useState(
    initial?.kind === "text"
      ? initial.text
      : initial?.kind === "chips"
        ? [...initial.picked, initial.typed ?? ""].filter(Boolean).join(", ")
        : "",
  );
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (text.trim()) onAnswer({ kind: "text", text: text.trim() });
      }}
    >
      {/* No autofocus: on a phone it would throw the keyboard up over the question. */}
      <textarea
        rows={5}
        value={text}
        maxLength={1200}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            if (text.trim()) onAnswer({ kind: "text", text: text.trim() });
          }
        }}
        aria-label="Your answer. Enter sends, Shift+Enter starts a new line."
        className="min-h-28 w-full resize-y rounded-md bg-white/60 px-2.5 py-2 text-sm leading-snug ring-1 ring-black/15 focus:outline-none focus-visible:ring-2 focus-visible:ring-black/40"
        placeholder="Type here, any way you like…"
      />
      <div className="flex flex-wrap gap-1.5">
        {examples.map((x) => (
          <button
            key={x}
            type="button"
            className={`${CHIP} py-1 text-xs`}
            onClick={() => setText((t) => (t.trim() ? `${t.trim()}, ${x}` : x))}
          >
            {x}
          </button>
        ))}
      </div>
      <div className={`flex items-center justify-between ${GO_ROW}`}>
        <button type="button" className={QUIET} onClick={() => onAnswer({ kind: "buttons" })}>
          I&apos;d rather tap
        </button>
        <button type="submit" className={GO} disabled={!text.trim()}>
          Next
        </button>
      </div>
    </form>
  );
}

/** One step in a check; `isNew` marks a line that changed since the last time this was checked. */
const stepRow = (label: string, minutes: number, isNew: boolean) => (
  <li key={label} className="flex justify-between gap-2">
    <span>
      ☐ {label}
      {isNew ? <span className="ml-1 rounded bg-black/10 px-1 text-[11px] font-semibold">new</span> : null}
    </span>
    {minutes ? <span className="shrink-0 opacity-75">{minutes} min</span> : null}
  </li>
);

type Steps = readonly { label: string; minutes: number }[];

/** What the student asked for at the last check of the same kind, and what was on it then. */
interface CheckBefore {
  choice: string;
  steps: Steps;
  /** The plan at that check, to tell what else changed. */
  plan: readonly Part[];
}

/** Whether a re-split actually made the steps smaller: more of them, or a shorter longest one. */
const smaller = (now: Steps, was: Steps) =>
  now.length > was.length || Math.max(0, ...now.map((s) => s.minutes)) < Math.max(0, ...was.map((s) => s.minutes));

/** The steps a check is about: Today's (must, then if there's time), or one Breakdown's. */
function checkSteps(plan: readonly Part[], kind: "today" | "steps", project: string): Steps {
  if (kind === "steps") return breakdownOf(plan, project)?.steps ?? [];
  const today = todayOf(plan);
  return [...(today?.must ?? []), ...(today?.ifTime ?? [])];
}

/** What a check says above its steps after the student asked for a change: what changed, or why nothing could. */
function checkHeading(now: Steps, plan: readonly Part[], before: CheckBefore | null): string | null {
  if (!before) return null;
  if (before.choice === "too much") return "Less for today:";
  if (before.choice !== "steps too big" && before.choice !== "smaller steps") return "Changed:";
  if (smaller(now, before.steps)) return "Smaller steps:";
  // A Breakdown that got more steps since the last check (the model split that instead).
  const splitElsewhere = plan.find(
    (p) => p.kind === "breakdown" && p.steps.length > (breakdownOf(before.plan, p.project)?.steps.length ?? p.steps.length),
  );
  return splitElsewhere?.kind === "breakdown"
    ? `${splitElsewhere.project} got smaller steps; today's were already short.`
    : "Today's steps are already short. Less for today instead?";
}

/** A check's step rows: Today's must-dos then its if-there's-time ones, or one Breakdown's steps. */
function CheckRows({
  kind,
  plan,
  project,
  isNew,
}: {
  kind: "today" | "steps";
  plan: readonly Part[];
  project: string;
  isNew: (label: string) => boolean;
}) {
  const row = (s: Steps[number]) => stepRow(s.label, s.minutes, isNew(s.label));
  if (kind === "steps") return <>{breakdownOf(plan, project)?.steps.map(row)}</>;
  const today = todayOf(plan);
  return (
    <>
      {today?.must.map(row)}
      {today?.ifTime.length ? <li className="mt-1 text-[12px] italic opacity-80">If there&apos;s time</li> : null}
      {today?.ifTime.map(row)}
    </>
  );
}

function Check({
  kind,
  plan,
  project,
  before,
  streaming,
  onAnswer,
}: {
  kind: "today" | "steps";
  plan: readonly Part[];
  project: string;
  before: CheckBefore | null;
  streaming: boolean;
  onAnswer: (a: Answer) => void;
}) {
  const was = new Set(before?.steps.map((s) => s.label));
  const isNew = (label: string) => !!before && !was.has(label);
  const heading = checkHeading(checkSteps(plan, kind, project), plan, before);
  // The chip just used doesn't come back (except "looks good").
  const offered = (kind === "today" ? TODAY_CHECK : STEPS_CHECK).filter((c) => c === "looks good" || c !== before?.choice);
  return (
    <div className="flex flex-col gap-2.5">
      {heading && !streaming ? <p className="text-[12px] font-semibold">{heading}</p> : null}
      <ul className="flex flex-col gap-1 rounded-md bg-black/5 px-2.5 py-2 text-[13px] leading-snug">
        <CheckRows kind={kind} plan={plan} project={project} isNew={isNew} />
      </ul>
      <div className="flex flex-wrap gap-1.5">
        {offered.map((c) => (
          <button key={c} type="button" className={CHIP} onClick={() => onAnswer({ kind: "check", choice: c })}>
            {c}
          </button>
        ))}
      </div>
    </div>
  );
}

// --- A sticky that curls away on its own -------------------------------------------

/** Plays the Welcome pad's corner curl over ~550 ms (a fade with reduced motion), then calls onGone. */
function CurlingSheet({
  color,
  w,
  h,
  children,
  onGone,
}: {
  color: PaperColor;
  w: number;
  h: number;
  children: ReactNode;
  onGone: () => void;
}) {
  const reduced = useReducedMotion();
  const [t, setT] = useState(0);
  // The latest onGone, without restarting the curl when the caller passes a new one.
  const gone = useEffectEvent(onGone);
  useEffect(() => {
    let raf = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      const k = Math.min(1, (now - t0) / (reduced ? 220 : 550));
      setT(k * k * (3 - 2 * k));
      if (k < 1) raf = requestAnimationFrame(tick);
      else gone();
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [reduced]);
  let clip: string | undefined;
  let flap: ReactNode = null;
  let transform = `translateY(${-t * 8}px)`;
  let opacity = t > 0.9 ? (1 - t) * 10 : 1;
  if (reduced) {
    transform = `translateY(${-t * 30}px)`;
    opacity = 1 - t;
  } else {
    const c = foldAt(t, w, h);
    clip = clipPath(keptPart(w, h, c));
    const L = 3 * Math.max(w, h);
    const ox = (L - w) / 2,
      oy = (L - h) / 2;
    const at = ((c + ox + oy) / (2 * L)) * 100;
    const paper = PAPER[color].bg;
    flap = (
      <div
        aria-hidden
        className="pointer-events-none absolute"
        style={{
          left: -ox,
          top: -oy,
          width: L,
          height: L,
          clipPath: clipPath(flapPart(w, h, c), ox, oy),
          background: `linear-gradient(135deg, ${paper} 0%, #fffdf3 ${Math.max(0, at - 18)}%, ${paper} ${Math.max(0, at - 6)}%, rgba(0,0,0,.18) ${at}%), ${paper}`,
          filter: "drop-shadow(-4px -4px 6px rgba(0,0,0,.28))",
        }}
      />
    );
  }
  return (
    <div aria-hidden inert className="pointer-events-none absolute inset-0 z-20" style={{ transform, opacity }}>
      <div style={{ clipPath: clip }}>
        <Paper color={color} label="planning" width={w} minHeight={h}>
          <div style={{ height: h - 36 }} className="overflow-hidden">
            {children}
          </div>
        </Paper>
      </div>
      {flap}
    </div>
  );
}

/** A small, fluid sticky for the stack and the plan preview. `maybe`: it holds a guess (a dashed edge). */
function MiniPaper({ color, maybe, children }: { color: PaperColor; maybe?: boolean; children: ReactNode }) {
  return (
    <div
      className={`sticky-paper relative px-3 pb-3 pt-4 ${maybe ? "outline-dashed outline-1 -outline-offset-4 outline-black/35" : ""}`}
      style={paperStyle(color)}
    >
      {children}
    </div>
  );
}

// --- The plan preview ------------------------------------------------------------

const ZONES: { id: Zone; title: string }[] = [
  { id: "doing", title: "Now" },
  { id: "coming", title: "Coming up" },
  { id: "keeping", title: "Keep handy" },
];

/** The pad speaks as the wall does (Loose ends, Once a week, must-dos). */
const plain = plainWords;

/** How many lines a preview card shows: Today in full (it's capped at about 9 already), others 6. */
const LINE_CAP = (p: Planned) => (p.sticky.plan?.part === "today" ? 12 : 6);

/** A preview line: its text, and whether it carries a date the student never gave. */
interface Line {
  text: string;
  unsure?: boolean;
}

/**
 * A System sticky's title and a few lines, as the preview shows them. A date
 * for one of `unsure` (deadline labels the student gave no date for) shows as
 * "date?", so a guess never reads as a fact.
 */
function previewOf(p: Planned, unsure: ReadonlySet<string>, rough: boolean): { title: string; lines: Line[] } {
  const s = p.sticky;
  const doubt = (label: string) => [...unsure].some((u) => label.toLowerCase().includes(u));
  if (s.kind === "timer") return { title: "Focus block", lines: [{ text: `${s.timer?.minutes ?? 15} min timer` }] };
  if (s.kind === "countdown") {
    return {
      title: "Dates",
      lines: (s.countdown?.events ?? []).map((e) =>
        doubt(e.label) || !e.date
          ? { text: `${e.label} · date?`, unsure: true }
          : { text: `${e.label} · ${/· due \w+ \d+$/.test(e.label) ? "start " : ""}${dateText(e.date, true)}` },
      ),
    };
  }
  // Blank Breakdown lines ("☐ …") are the student's to fill on the wall; the preview leaves them out.
  const raw = s.text.split("\n").filter((l) => l.trim() && !/^\|?-{3}/.test(l) && l.trim() !== "| | |" && !/^\s*- \[ \]\s*…\s*$/.test(l));
  const head = raw[0]?.startsWith("#") ? raw.shift()!.replace(/^#+\s*/, "") : s.plan?.part === "focus-note" ? "This block" : "";
  // The weekly look-back's steps are the app's own; one line says what it's for.
  if (s.plan?.part === "reset") return { title: head, lines: [{ text: "5 minutes to tidy up and pick next week's to-dos" }] };
  // A low day: Today leads with its one small thing, as it will on the wall.
  const lowLead = rough && s.plan?.lowDay && s.plan.part === "today" ? roughDayLead(s.text, s.plan.lowDay) : null;
  const lead: Line[] = !lowLead
    ? []
    : "task" in lowLead
      ? [{ text: `Just this today: ${plain(lowLead.task.text.replace(/^\s*[-*+]\s+\[[ xX]\]\s*/, ""))}` }]
      : [{ text: `Rough day: ${plain(lowLead.say)}` }];
  // The lead already shows the first task; the list doesn't repeat it.
  const rest = lowLead && "task" in lowLead ? raw.filter((l) => l !== lowLead.task.text) : raw;
  return {
    title: head,
    lines: [
      ...lead,
      ...rest.map((l) => {
        const text = plain(
          l
            .replace(/^\s*- \[ \]\s*/, "☐ ")
            .replace(/^\s*- /, "")
            .replace(/\*+/g, "")
            .replace(/^\|\s*|\s*\|$/g, "")
            .replace(/\s*\|\s*/g, " · "),
        );
        // This week's dated lines read "Tue, Dec 15 · Maths sheet".
        const dated = /^(\w{3}, \w{3} \d{1,2}) · (.+)$/.exec(text);
        return dated && doubt(dated[2]!) ? { text: `${dated[2]} · date?`, unsure: true } : { text };
      }),
    ],
  };
}

/**
 * Each card's key: its part and heading (a Breakdown's project, a Routine's name),
 * with a count for repeats. Sticky ids are new on every rebuild, and the plan's
 * priority order can put a new sticky between old ones, so neither the id nor
 * the position names a card.
 */
function previewKeys(cards: { p: Planned; v: { title: string; lines: Line[] } }[]): string[] {
  const seen = new Map<string, number>();
  return cards.map(({ p, v }) => {
    const base = `${p.sticky.plan?.part}:${v.title}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return n ? `${base}#${n}` : base;
  });
}

/**
 * Which cards just changed: their keys, for a moment. The rest of the preview
 * stays quiet, so the question is the loudest thing on screen.
 */
function useJustChanged(sigs: ReadonlyMap<string, string>): ReadonlySet<string> {
  const [was, setWas] = useState(sigs);
  const [fresh, setFresh] = useState<ReadonlySet<string>>(new Set());
  if (was !== sigs) {
    const changed = new Set([...sigs].filter(([k, v]) => was.get(k) !== v).map(([k]) => k));
    setWas(sigs);
    if (changed.size) setFresh(changed);
  }
  useEffect(() => {
    if (!fresh.size) return;
    const t = setTimeout(() => setFresh(new Set()), 1400);
    return () => clearTimeout(t);
  }, [fresh]);
  return fresh;
}

function PlanPreview({ planned, unsure, rough }: { planned: Planned[]; unsure: ReadonlySet<string>; rough: boolean }) {
  const zones = useMemo(
    () =>
      ZONES.map((z) => {
        const cards = planned
          .filter((p) => p.zone === z.id && p.sticky.plan?.part !== "focus")
          .map((p) => ({ p, v: previewOf(p, unsure, rough) }));
        return { z, cards, keys: previewKeys(cards) };
      }),
    [planned, unsure, rough],
  );
  const sigs = useMemo(
    () => new Map(zones.flatMap(({ cards, keys }) => cards.map((c, i) => [keys[i]!, JSON.stringify(c.v)] as const))),
    [zones],
  );
  const fresh = useJustChanged(sigs);
  return (
    <div className="grid w-full grid-cols-1 gap-3 sm:grid-cols-3">
      {zones.map(({ z, cards, keys }) => {
        return (
          <div key={z.id} className="flex flex-col gap-2">
            <p className="text-[12px] uppercase tracking-widest text-amber-100/75">{z.title}</p>
            {cards.map(({ p, v }, n) => {
              const key = keys[n]!;
              return (
                <div
                  key={key}
                  className={`transition-[opacity,filter] duration-700 motion-safe:animate-[planfade_.5s_ease] ${fresh.has(key) ? "" : "opacity-90 saturate-[.8]"}`}
                  style={{ transform: `rotate(${tiltFor(key) * 0.5}deg)` }}
                >
                  <MiniPaper color={p.sticky.color} maybe={v.lines.some((l) => l.unsure)}>
                    {v.title ? <p className="text-[13px] font-semibold">{v.title}</p> : null}
                    <ul className="mt-0.5 text-[12px] leading-snug">
                      {v.lines.slice(0, LINE_CAP(p)).map((l, j) => (
                        <li key={j} className={l.unsure ? "italic opacity-90" : l.text.startsWith("☐") ? "" : "italic opacity-85"}>
                          {l.text}
                        </li>
                      ))}
                      {v.lines.length > LINE_CAP(p) ? <li className="opacity-70">…</li> : null}
                    </ul>
                  </MiniPaper>
                </div>
              );
            })}
            {!planned.some((p) => p.zone === z.id) ? <div className="h-16 rounded-md border border-dashed border-white/15" /> : null}
          </div>
        );
      })}
    </div>
  );
}

// --- The answered stack ------------------------------------------------------------

interface Answered {
  /** Which question it answers: "energy", "level", "chosen", or `turn-<n>` for the model's nth. */
  id: string;
  q: string;
  a: string;
  color: PaperColor;
  /** Going back to it asks what came after again. */
  asksAgain: boolean;
  /** It's the one on the pad now, being changed (it keeps its place). */
  changing?: boolean;
  /** Came after the one being changed: kept until the new answer, then asked again if it differs. */
  kept?: boolean;
}

/**
 * The answered stickies, oldest first: energy, how you work, each model
 * question, then the level choice. A question asked again shows once, with its
 * latest answer; "build my plan now" and "buttons, please" aren't answers.
 */
function answeredOf(st: Saved): Answered[] {
  const stack: Answered[] = [];
  // Energy and the level rows keep their place while they're being changed, so nothing slides under a finger.
  if (st.energy && (st.stage !== "energy" || st.session)) {
    stack.push({
      id: "energy",
      q: "How's your energy today?",
      a: st.energySkipped ? "skipped" : st.energy,
      color: "butter",
      asksAgain: false,
      changing: st.stage === "energy",
    });
  }
  if (st.session) {
    const n = LEVEL_ROWS.filter((_, i) => st.levelAnswers[i] && st.levelAnswers[i] !== "skip").length;
    const a = n ? `${n} of ${LEVEL_ROWS.length} answered` : "skipped";
    stack.push({ id: "level", q: "How you work", a, color: "sky", asksAgain: false, changing: st.stage === "level" });
  }
  for (const [i, e] of (st.session?.exchanges ?? []).entries()) {
    const r = readTurn(e.turn);
    const a = answerShown(e.answer);
    if (!a) continue;
    const item = { id: `turn-${i}`, q: questionOf(r.next, r.plan), a, color: COLORS[(i + 2) % COLORS.length]!, asksAgain: true };
    const last = stack[stack.length - 1];
    if (last?.asksAgain && last.q === item.q) stack[stack.length - 1] = item;
    else stack.push(item);
  }
  // A question gone back to stays in the stack, marked, until it's answered again.
  const u = st.undoChange;
  if (u && st.session && st.session.exchanges.length === u.at) {
    const r = readTurn(st.turn);
    const a = answerShown(u.answer);
    if (a)
      stack.push({
        id: "changing",
        q: questionOf(r.next, r.plan),
        a,
        color: COLORS[(u.at + 2) % COLORS.length]!,
        asksAgain: false,
        changing: true,
      });
    for (const [j, e] of u.session.exchanges.slice(u.at + 1).entries()) {
      const k = readTurn(e.turn);
      const ka = answerShown(e.answer);
      if (ka)
        stack.push({
          id: `kept-${j}`,
          q: questionOf(k.next, k.plan),
          a: ka,
          color: COLORS[(u.at + j + 3) % COLORS.length]!,
          asksAgain: false,
          kept: true,
        });
    }
  }
  return stack;
}

/**
 * The answered stack: beside the pad on wide screens, a scrolling row above it
 * on narrow ones (it comes after the pad in the DOM, so Tab reaches the
 * question first). Going back to a model question asks first, since what came
 * after it is asked again.
 */
function AnsweredStack({ stack, onPick }: { stack: Answered[]; onPick: (id: string) => void }) {
  const row = useRef<HTMLDivElement>(null);
  // Narrow screens: folded to one line until asked (the question comes first); wide: always open.
  const [open, setOpen] = useState(false);
  // While an answer is being changed the stack shows where you are, so it opens.
  const showing = open || stack.some((x) => x.changing);
  // A new answer lands at the end of the row: bring it into view on narrow screens.
  useEffect(() => {
    const el = row.current;
    if (!el || el.scrollWidth <= el.clientWidth) return;
    el.scrollTo({ left: el.scrollWidth, behavior: window.matchMedia(REDUCED_MOTION_QUERY).matches ? "auto" : "smooth" });
  }, [stack.length]);
  // On wide screens the column is kept from the start, so the pad doesn't jump at the first answer.
  if (!stack.length) return <div aria-hidden className="order-first hidden lg:block lg:w-52" />;
  return (
    <nav aria-label="Your answers" className="order-first flex w-full max-w-[400px] flex-col gap-1 lg:w-52">
      <p className="hidden text-[12px] uppercase tracking-widest text-amber-100/75 lg:block">Your answers · tap to change</p>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={showing}
        className={`self-start rounded-full bg-black/40 px-3 py-1 text-xs text-amber-50/90 ring-1 ring-white/15 pointer-coarse:min-h-11 lg:hidden ${FOCUS}`}
      >
        Your answers ({stack.length}) · change {showing ? "▴" : "▾"}
      </button>
      {/* A scrolling row on narrow screens, faded at the edge so it reads as more. */}
      <div
        ref={row}
        className={`${showing ? "flex" : "hidden"} lg:flex flex-row flex-nowrap gap-2 overflow-x-auto px-3 pb-2 pt-1 [mask-image:linear-gradient(to_right,#000_85%,transparent)] lg:flex-col lg:overflow-visible lg:p-0 lg:[mask-image:none]`}
      >
        {stack.map((x, i) => (
          <div
            key={x.id}
            className={`w-44 shrink-0 lg:w-full ${x.kept ? "opacity-55" : ""}`}
            style={{ transform: `rotate(${tiltFor(`a${i}`) * 0.6}deg)` }}
          >
            <MiniPaper color={x.color}>
              {x.changing || x.kept ? (
                <div className="text-left" aria-current={x.changing ? "step" : undefined}>
                  <span className="block text-[12px] leading-snug opacity-85">{x.q}</span>
                  <span className="block whitespace-pre-line text-[13px] font-semibold leading-snug">{x.a}</span>
                  <span className="mt-1 block text-[11px] font-semibold uppercase tracking-wider opacity-80">
                    {x.changing ? "changing…" : "kept for now"}
                  </span>
                </div>
              ) : (
                // Straight back to it: "Keep what I had" on the pad puts everything back.
                <button
                  type="button"
                  onClick={() => onPick(x.id)}
                  className={`block w-full text-left transition hover:-translate-y-0.5 ${FOCUS}`}
                  aria-label={`Change your answer to: ${x.q} (you said ${x.a.replace(/\n/g, ", ")})`}
                >
                  <span className="block text-[12px] leading-snug opacity-85">{x.q}</span>
                  <span className="block whitespace-pre-line text-[13px] font-semibold leading-snug">{x.a}</span>
                </button>
              )}
            </MiniPaper>
          </div>
        ))}
      </div>
    </nav>
  );
}

/** The plan so far, by Zone: always shown on wide screens, folded behind a button on narrow ones. */
function PlanSoFar({
  planned,
  unsure,
  rough,
  waiting,
  kept,
}: {
  planned: Planned[];
  unsure: ReadonlySet<string>;
  rough: boolean;
  waiting: boolean;
  kept: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <section aria-label="Your plan so far" className="w-full max-w-[400px] lg:max-w-xl">
      <p className="mb-2 hidden font-serif text-lg text-amber-50/90 lg:block">Your plan so far</p>
      {waiting ? <p className="mb-2 text-[13px] text-amber-100/80">It fills in from your answers.</p> : null}
      {kept ? <p className="mb-2 text-[13px] text-amber-100/80">As it was. It changes when you answer again.</p> : null}
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className={`w-full rounded-md bg-black/40 px-3 py-2 text-left text-sm text-amber-50/85 ring-1 ring-white/15 lg:hidden ${FOCUS}`}
      >
        Your plan so far{planned.length ? ` · ${planned.length} stickies` : ""} {open ? "▴" : "▾"}
      </button>
      <div className={`${open ? "mt-3 block" : "hidden"} lg:block ${kept ? "opacity-60" : ""}`}>
        <PlanPreview planned={planned} unsure={unsure} rough={rough} />
      </div>
    </section>
  );
}

// --- The stickies on the pad, one per stage ---------------------------------------

/** Each energy, as the student reads it: a word and what it does to today. */
const ENERGY_SAY: Record<Energy, [string, string]> = {
  low: ["Low", "Keep today tiny"],
  OK: ["OK", "A normal day"],
  good: ["Good", "Up for a bit more"],
};

function EnergyQuestion({ energy, onPick }: { energy: Energy | null; onPick: (e: Energy) => void }) {
  return (
    <div className="flex flex-col gap-2">
      {ENERGY.map((e) => (
        <button
          key={e}
          type="button"
          aria-pressed={energy === e}
          className={`rounded-md px-3 py-2.5 text-left ring-1 ring-black/15 transition ${FOCUS} ${energy === e ? "bg-black/80 text-amber-50" : "hover:bg-black/5"}`}
          onClick={() => onPick(e)}
        >
          <span className="block text-[15px] font-semibold">{ENERGY_SAY[e][0]}</span>
          <span className="block text-[12px] opacity-85">{ENERGY_SAY[e][1]}</span>
        </button>
      ))}
    </div>
  );
}

function LevelQuestions({ answers, onPick }: { answers: (LevelAnswer | undefined)[]; onPick: (row: number, c: LevelAnswer) => void }) {
  return (
    <div className="flex flex-col gap-2.5">
      <p className="-mt-1 text-[12px] opacity-80">Skip any you like.</p>
      {LEVEL_ROWS.map((row, i) => (
        <fieldset key={row}>
          <legend className="text-[13px] leading-snug">{row}</legend>
          <div className="mt-1 flex flex-wrap gap-1.5">
            {LEVEL_CHIPS.map((c) => (
              <button
                key={c}
                type="button"
                aria-pressed={answers[i] === c}
                className={`${CHIP} py-1 text-xs ${answers[i] === c ? CHIP_ON : ""}`}
                onClick={() => onPick(i, c)}
              >
                {c}
              </button>
            ))}
          </div>
        </fieldset>
      ))}
    </div>
  );
}

function LevelChoice({
  level,
  suggested,
  lastTime,
  lowDay,
  roughOff,
  onRough,
  onChoose,
}: {
  level: Level;
  suggested: Level;
  lastTime: Level | null;
  lowDay: boolean;
  roughOff: boolean;
  onRough: (off: boolean) => void;
  onChoose: (l: Level) => void;
}) {
  // A radio group: one Tab stop (the chosen one); the arrow keys move the choice.
  const onKey = (e: { key: string; preventDefault: () => void; currentTarget: HTMLElement }, l: Level) => {
    const step = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = LEVELS[(LEVELS.indexOf(l) + step + LEVELS.length) % LEVELS.length]!;
    onChoose(next);
    const group = e.currentTarget.parentElement;
    requestAnimationFrame(() => group?.querySelector<HTMLElement>(`[data-level="${next}"]`)?.focus());
  };
  const badge = (text: string, on: boolean) => (
    <span className={`ml-auto shrink-0 rounded-full px-1.5 py-px text-[11px] font-semibold ${on ? "bg-amber-50/20" : "bg-black/10"}`}>
      {text}
    </span>
  );
  return (
    <div className="flex flex-col gap-1.5">
      {lastTime && lastTime !== suggested ? (
        <p className="text-[12px] leading-snug opacity-90">
          Last time you chose &ldquo;{LEVEL_SAY[lastTime]}&rdquo;; today&apos;s answers suggest &ldquo;{LEVEL_SAY[suggested]}&rdquo;. Either
          is fine.
        </p>
      ) : null}
      {/* A low day eases today's start: said first, where it's seen, and it can be switched off. */}
      {lowDay ? (
        <p className="mb-0.5 text-[12px] leading-snug">
          {roughOff ? "Today starts with the full list." : "It's a low day, so Today starts with one small thing."}{" "}
          <button
            type="button"
            className={`underline underline-offset-2 pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center ${FOCUS}`}
            onClick={() => onRough(!roughOff)}
          >
            {roughOff ? "Start small after all" : "Turn that off"}
          </button>
        </p>
      ) : null}
      <div className="flex flex-col gap-1.5" role="radiogroup" aria-label="How much your plan keeps track of">
        {LEVELS.map((l) => (
          <button
            key={l}
            type="button"
            role="radio"
            aria-checked={level === l}
            tabIndex={level === l ? 0 : -1}
            data-level={l}
            onKeyDown={(e) => onKey(e, l)}
            onClick={() => onChoose(l)}
            className={`rounded-md px-3 py-2 text-left text-sm ring-1 ring-black/15 ${FOCUS} ${level === l ? "bg-black/80 text-amber-50" : "hover:bg-black/5"}`}
          >
            {/* What the wall will do leads; the student's own words for it follow. */}
            <span className="flex items-start gap-2">
              <span className="font-semibold leading-snug">{LEVEL_MEANS[l]}</span>
              {l === lastTime ? badge("last time", level === l) : l === suggested ? badge("suggested", level === l) : null}
            </span>
            <span className="block text-[12px] opacity-85">&ldquo;{LEVEL_SAY[l]}&rdquo;</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** The model's question, answered with chips, typing, or a check of the plan. */
/** The last check of the same kind before this one: what was asked for, and its steps then. */
function checkBefore(st: Saved, kind: "check-today" | "check-steps", project: string): CheckBefore | null {
  const xs = st.session?.exchanges ?? [];
  for (let i = xs.length - 1; i >= 0; i--) {
    const r = readTurn(xs[i]!.turn);
    const a = xs[i]!.answer;
    if (r.next?.kind !== kind || a.kind !== "check") continue;
    return { choice: a.choice, steps: checkSteps(r.plan, kind === "check-today" ? "today" : "steps", project), plan: r.plan };
  }
  return null;
}

/**
 * A question's chips, less any that repeat what the student already said
 * ("english essay" right after they typed it), keeping at least two.
 */
function freshChips(chips: string[], st: Saved): string[] {
  const said = (st.session?.exchanges ?? [])
    .flatMap((e) =>
      e.answer.kind === "chips" ? [...e.answer.picked, e.answer.typed ?? ""] : e.answer.kind === "text" ? [e.answer.text] : [],
    )
    .join(" \n ")
    .toLowerCase();
  // The footer already has these; a chip saying the same thing is one choice too many.
  const exits = chips.filter((c) => !/^(i don'?t know|not sure|idk|skip|dunno)\b/i.test(c.trim()));
  const kept = exits.filter((c) => c.length < 4 || !said.includes(c.toLowerCase()) || /^(no|nope|none|nothing|yes)/i.test(c));
  return kept.length >= 2 ? kept : exits.length >= 2 ? exits : chips;
}

/** Questions about what's on (due, coming, big, outside school): several things can be true, whatever the model said. */
const PICK_ANY = /\b(due|coming up|anything big|before the (semester|term)|this week|outside school|what else)\b/i;

function TurnAnswer({
  next,
  plan,
  tapMode,
  sheetKey,
  st,
  streaming,
  onAnswer,
}: {
  next: Next;
  plan: readonly Part[];
  tapMode: boolean;
  sheetKey: string;
  st: Saved;
  streaming: boolean;
  onAnswer: (a: Answer) => void;
}) {
  const initial = st.prefill;
  switch (next.kind) {
    case "ask":
      return (
        <Chips
          key={sheetKey}
          chips={st.prefill ? next.chips : freshChips(next.chips, st)}
          multi={next.multi || PICK_ANY.test(next.question)}
          onAnswer={onAnswer}
          allowTyping
          initial={initial}
        />
      );
    case "text":
      // Typed questions are for typed mode only: in tap mode its examples are the chips.
      return tapMode ? (
        <Chips key={sheetKey} chips={freshChips(next.examples, st)} multi={false} onAnswer={onAnswer} allowTyping initial={initial} />
      ) : (
        <TextQuestion key={sheetKey} examples={next.examples} onAnswer={onAnswer} initial={initial} />
      );
    case "check-today":
      return (
        <Check kind="today" plan={plan} project="" before={checkBefore(st, "check-today", "")} streaming={streaming} onAnswer={onAnswer} />
      );
    case "check-steps":
      return (
        <Check
          kind="steps"
          plan={plan}
          project={next.project}
          before={checkBefore(st, "check-steps", next.project)}
          streaming={streaming}
          onAnswer={onAnswer}
        />
      );
    case "done":
      return null;
  }
}

/** The session just switched to the short path (two skips or "I don't know"s in a row). */
const shortNow = (st: Saved) => !!st.session?.exchanges.at(-1)?.notes?.some((n) => n.startsWith("Switch to the short path"));

/** The check answers that ask for a change. */
const CHANGES = new Set(["too much", "steps too big", "fewer, bigger steps", "smaller steps"]);

/**
 * Right after a check asked for a change, and the model moved on to something
 * else: what the steps are now, so the change is seen, not just trusted.
 * (Asked again, the check shows its own "Smaller steps:" heading instead.)
 */
function AfterCheck({ st, next, plan }: { st: Saved; next: Next; plan: readonly Part[] }) {
  const last = st.session?.exchanges.at(-1);
  if (!last || last.answer.kind !== "check" || !CHANGES.has(last.answer.choice)) return null;
  const was = readTurn(last.turn).next;
  if (!was || (was.kind !== "check-today" && was.kind !== "check-steps") || was.kind === next.kind) return null;
  const kind = was.kind === "check-today" ? "today" : "steps";
  const project = was.kind === "check-steps" ? was.project : "";
  const now = checkSteps(plan, kind, project);
  const before = new Set(checkSteps(readTurn(last.turn).plan, kind, project).map((x) => x.label));
  if (!now.length) return null;
  const name = kind === "today" ? "Today" : (breakdownOf(plan, project)?.project ?? project);
  return (
    <div className="mb-2.5 rounded-md bg-black/5 px-2.5 py-2 text-[12px] leading-snug">
      <p className="font-semibold">
        {name} now: {now.length} {now.length === 1 ? "step" : "steps"}
      </p>
      <ul className="mt-0.5">{now.slice(0, 5).map((x) => stepRow(x.label, x.minutes, !before.has(x.label)))}</ul>
      {now.length > 5 ? <p className="opacity-80">…and {now.length - 5} more</p> : null}
    </div>
  );
}

/** What the error sheet says: the key's own message, a dropped connection, or the AI not answering. */
function errorSay(error: string): string {
  if (/API key/.test(error)) return error;
  if (isResting(error)) return "The AI is resting for a few minutes. Your answers are saved; try again soon.";
  if (/failed to fetch|load failed|networkerror|network|offline/i.test(error)) return "The connection dropped. Your answers are saved.";
  return "The AI didn't answer that time. Your answers are saved.";
}

/** A model turn's sticky: the question (greyed while it streams), the thinking sheet, or what went wrong. */
function TurnBody({ pad, sheetKey }: { pad: PlanningSession; sheetKey: string }) {
  const { st, setSt, turn, plan, error, streaming, offerTyping, setOfferTyping, ask, answerTurn, keepWhatIHad } = pad;
  const n = turn.next;
  if (error) {
    return (
      <div className="flex flex-col gap-2 text-sm">
        {/* A missing key is worth naming; otherwise the connection, or the AI itself. */}
        <p className="opacity-85">{errorSay(error)}</p>
        <div className="flex gap-2">
          <button type="button" className={GO} onClick={() => st.session && void ask(st.session)}>
            Try again
          </button>
          {/* Only once something's been answered: before that the plan is the model's guess. */}
          {plan.length && (st.session?.exchanges.length ?? 0) > 0 ? (
            <button
              type="button"
              className={CHIP}
              onClick={() => setSt((s) => ({ ...s, stage: "choose", chosen: s.chosen ?? s.session?.level ?? "Carried" }))}
            >
              build my plan now
            </button>
          ) : null}
        </div>
      </div>
    );
  }
  if (!n)
    return (
      <p role="status" className="text-sm opacity-80 motion-safe:animate-pulse">
        Thinking of the next question…
      </p>
    );
  const tapMode = st.session?.mode === "tap";
  return (
    <div className={streaming ? "pointer-events-none opacity-60" : undefined} aria-busy={streaming}>
      {shortNow(st) ? <p className="mb-2 text-[12px] leading-snug">Let&apos;s keep it short today. You can plan more any time.</p> : null}
      {st.undoChange ? (
        <p className="mb-2 text-[12px] leading-snug">
          Pick again, or{" "}
          <button
            type="button"
            className={`font-semibold underline underline-offset-2 pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center ${FOCUS}`}
            onClick={keepWhatIHad}
          >
            Keep what I had
          </button>
        </p>
      ) : null}
      {offerTyping && tapMode ? (
        <div className="mb-2 flex flex-wrap items-center gap-1.5 rounded-md bg-black/5 px-2 py-1.5 text-[12px]">
          <span>Want to just type the rest?</span>
          <button
            type="button"
            className={`${CHIP} text-xs`}
            onClick={() => (setSt((s) => ({ ...s, pendingMode: "typed" })), setOfferTyping(false))}
          >
            yes, I&apos;ll type
          </button>
          <button type="button" className={`${CHIP} text-xs`} onClick={() => setOfferTyping(false)}>
            keep buttons
          </button>
        </div>
      ) : null}
      {!streaming ? <AfterCheck st={st} next={n} plan={plan} /> : null}
      <TurnAnswer next={n} plan={plan} tapMode={tapMode} sheetKey={sheetKey} st={st} streaming={streaming} onAnswer={answerTurn} />
    </div>
  );
}

/** Under a model's question: skip this one and I don't know (for questions), and build my plan now. */
function TurnFooter({
  next,
  answerable,
  canBuild,
  onAnswer,
}: {
  next: Next;
  answerable: boolean;
  canBuild: boolean;
  onAnswer: (a: Answer) => void;
}) {
  return (
    <>
      <span className="flex gap-1">
        {next.kind === "ask" || next.kind === "text" ? (
          <>
            <button type="button" className={QUIET} disabled={!answerable} onClick={() => onAnswer({ kind: "skip" })}>
              skip this one
            </button>
            <button type="button" className={QUIET} disabled={!answerable} onClick={() => onAnswer({ kind: "idk" })}>
              I don&apos;t know
            </button>
          </>
        ) : null}
      </span>
      {/* Only once something's been answered: before that the plan is the model's guess. */}
      {canBuild ? (
        <button type="button" className={`${QUIET} opacity-80`} disabled={!answerable} onClick={() => onAnswer({ kind: "build-now" })}>
          build my plan now →
        </button>
      ) : null}
    </>
  );
}

/** Each stage's paper; a model turn's colour moves on with each answer. */
function sheetColor(st: Saved): PaperColor {
  switch (st.stage) {
    case "energy":
    case "choose":
      return "butter";
    case "level":
      return "sky";
    case "room":
      return "mint";
    case "model":
      return COLORS[((st.session?.exchanges.length ?? 0) + 2) % COLORS.length]!;
  }
}

/** What one stage's sheet says: its question, the answers under it, and its footer. */
interface SheetContent {
  title: string;
  body: ReactNode;
  footer: ReactNode;
}

/** Each stage's question, answers and footer. */
/** What the pad knows beyond the session: what Build does to the wall, and last time's choices. */
interface SheetExtras {
  landing: string;
  last: LastChoice | null;
}

function sheetContent(pad: PlanningSession, level: Level, onBuild: () => void, sheetKey: string, extras: SheetExtras): SheetContent {
  const { st, setSt, turn, plan, error, streaming, answerTurn, pickEnergy, submitLevels } = pad;
  switch (st.stage) {
    case "energy":
      return {
        title: "How's your energy today?",
        body: <EnergyQuestion energy={st.energy} onPick={pickEnergy} />,
        footer: (
          <button type="button" className={QUIET} onClick={() => pickEnergy(st.energy ?? "OK", true)}>
            skip
          </button>
        ),
      };
    case "level":
      return {
        title: "Three quick ones about how you work",
        body: (
          <LevelQuestions
            answers={st.levelAnswers}
            onPick={(row, c) =>
              setSt((s) => {
                // Tapping the picked answer again clears it ("Skip any you like").
                const a = [...s.levelAnswers];
                a[row] = a[row] === c ? undefined : c;
                return { ...s, levelAnswers: a };
              })
            }
          />
        ),
        // In the footer, which never scrolls: Next is in reach on a phone. "Same as
        // last time" sits beside it, so it leaving (at the first pick) moves nothing.
        footer: (
          <>
            {extras.last && !st.levelAnswers.some(Boolean) ? (
              <button type="button" className={`${CHIP} text-xs`} onClick={() => submitLevels(extras.last!.levelAnswers)}>
                Same as last time
              </button>
            ) : (
              <span />
            )}
            <button type="button" className={`${GO} shrink-0`} onClick={() => submitLevels()}>
              Next
            </button>
          </>
        ),
      };
    case "choose":
    case "room": // an older saved session: there's no room step any more
      return {
        title: "How much should your plan keep track of?",
        body: (
          <LevelChoice
            level={level}
            suggested={st.session?.level ?? "Carried"}
            lastTime={extras.last?.level ?? null}
            lowDay={st.energy === "low"}
            roughOff={st.roughOff}
            onRough={(roughOff) => setSt((s) => ({ ...s, roughOff }))}
            onChoose={(l) => setSt((s) => ({ ...s, chosen: l }))}
          />
        ),
        // In the footer, which never scrolls: the last button is always in reach.
        // What Build does to the wall, said right beside it.
        footer: (
          <>
            <p className="pr-3 text-[12.5px] leading-snug">{extras.landing}</p>
            <button type="button" data-build-plan className={`${GO} shrink-0`} onClick={onBuild}>
              Build my plan
            </button>
          </>
        ),
      };
    case "model": {
      const n = turn.next;
      if (error) return { title: "That didn't come through", body: <TurnBody pad={pad} sheetKey={sheetKey} />, footer: null };
      return {
        title: n ? questionOf(n, plan) : "…",
        body: <TurnBody pad={pad} sheetKey={sheetKey} />,
        footer: n ? (
          <TurnFooter next={n} answerable={!streaming} canBuild={(st.session?.exchanges.length ?? 0) > 0} onAnswer={answerTurn} />
        ) : null,
      };
    }
  }
}

/** The pad's progress note: nearly done near the end, writing while the model answers. */
function sheetProgress({ st, turn, streaming }: PlanningSession): string {
  const nearlyDone = st.stage === "choose" || st.stage === "room" || (st.stage === "model" && turn.next?.kind === "check-today");
  if (nearlyDone) return "nearly done";
  if (streaming && st.stage === "model" && turn.next) return "writing…";
  // Where you are: the short path says it's short; near the turn limit, that it's nearly over.
  const s = st.session;
  if (st.stage !== "model" || !s || !turn.next || st.undoChange) return "";
  const left = TURN_LIMIT[s.mode] - s.exchanges.length;
  if (s.path === "short") return "a short one today";
  return left <= 3 ? "a few more at most" : `question ${s.exchanges.length + 1}`;
}

/** The sticky on the pad now: its stage's question, and its footer. */
function PlanningSheet({ pad, level, onBuild, landing }: { pad: PlanningSession; level: Level; onBuild: () => void; landing: string }) {
  const { st } = pad;
  const { w, h } = usePadSize();
  const key = `${st.stage}-${st.session?.exchanges.length ?? 0}`;
  // Read once per pad: last time's choices don't change mid-session.
  const [last] = useState(lastChoice);
  const { title, body, footer } = sheetContent(pad, level, onBuild, key, { landing, last });
  // The last sheet: Build my plan scrolls into reach on a short screen (its body scrolls, the footer doesn't).
  const choosing = st.stage === "choose" || st.stage === "room";
  useEffect(() => {
    if (choosing)
      document
        .querySelector("[data-build-plan]")
        ?.scrollIntoView({ block: "nearest", behavior: window.matchMedia(REDUCED_MOTION_QUERY).matches ? "auto" : "smooth" });
  }, [choosing]);
  return (
    <PadSheet sheetKey={key} color={sheetColor(st)} w={w} h={h} title={title} body={body} footer={footer} progress={sheetProgress(pad)} />
  );
}

// --- The pad -----------------------------------------------------------------------

/** The preview before the first answer (one array, so the preview's change tracking stays still). */
const NOTHING_YET: Planned[] = [];

interface PlanningPadProps {
  onLeave: () => void;
  onBuilt: (b: BuiltPlan) => void;
  /** Opened from a room ("Plan again"): staying in it is offered first. */
  inRoom: boolean;
  /** The blurred still behind the pad (the lobby's); a room shows through instead. */
  still?: string;
}

export function PlanningPad({ onLeave, onBuilt, inRoom, still }: PlanningPadProps) {
  const pad = usePlanningSession();
  const { st, plan, today, streaming } = pad;
  const [confirmStart, setConfirmStart] = useState(false);
  // In a room the pad is a true modal: Tab can't wander into the room behind it.
  const dialog = useRef<HTMLDialogElement>(null);
  useModal(dialog, { on: inRoom, coversRoom: true });

  // --- The live plan ---
  const level = st.chosen ?? st.session?.level ?? "Carried";
  const lowDay = st.energy === "low";
  const answered = (st.session?.exchanges.length ?? 0) > 0;
  // Code keeps every date the student gave: a dated answer the model dropped joins the plan,
  // and a date nobody gave goes up as "no date yet".
  const earlier = useMemo(() => st.session?.exchanges.map((e) => readTurn(e.turn).plan) ?? [], [st.session]);
  // Code owns the dates: the wall's stand, the student's are kept, guesses are marked.
  const dates = useMemo(() => settleDates(plan, st.session, boardStore.getState().stickies, today), [plan, st.session, today]);
  const unsure = dates.unsure;
  const planned = useMemo(
    () =>
      buildSystem({
        plan: dates.plan,
        level,
        today,
        lowDay,
        rough: lowDay && !st.roughOff,
        unsure,
        old: boardStore.getState().stickies,
        // Notes this plan puts away, and any already on the pile: the Weekly reset asks to look them over.
        putAway: putAwayOf(boardStore.getState().stickies).length + putAwayStore.getState().notes.length,
        // A Must an earlier turn had and this plan dropped lands in the Brain dump
        // (not mid-stream, when the plan is still partial).
        earlier: streaming ? [] : earlier,
        trimToday: st.session ? trimmedToday(st.session) : false,
      }),
    [dates, level, today, lowDay, st.roughOff, unsure, streaming, earlier, st.session],
  );
  // Before the first answer the model has only guessed, and the old wall (with
  // its dates gone by) isn't the place to start: the preview waits for an answer.
  // Going back to the first question: the plan as it was stays in view (dimmed) until the new answer.
  const kept = useMemo<Planned[] | null>(() => {
    const u = st.undoChange;
    if (answered || !u) return null;
    const board = boardStore.getState().stickies;
    const settled = settleDates(u.plan, u.session, board, today);
    return buildSystem({ plan: settled.plan, level, today, lowDay, rough: lowDay && !st.roughOff, unsure: settled.unsure, old: board });
  }, [answered, st.undoChange, level, today, lowDay, st.roughOff]);
  const shown = answered ? planned : (kept ?? NOTHING_YET);

  const landing = useMemo(() => {
    const old = boardStore.getState().stickies.filter((s) => s.kind !== "vibe" && !s.temporary);
    const away = putAwayOf(old).length;
    const n = planned.length;
    if (!old.length) return `${n} stickies go on your wall. Every one can be changed after.`;
    return `${n} stickies take the place of the ${old.length} on your wall: their open to-dos come along${away ? `, and ${away === 1 ? "1 note is" : `${away} notes are`} put away` : ""}. You can undo it.`;
  }, [planned]);

  /** The plan lands in the room you're in, or (from the Welcome pad) the first room; "Change the room" is there after. */
  const build = () => {
    forgetPlanning();
    if (st.session) rememberChoice({ levelAnswers: st.session.levelAnswers, level });
    onBuilt({ planned, sceneId: inRoom ? null : RECORDED_SCENES[0]!.id, rough: lowDay && !st.roughOff, level });
  };

  const control = `rounded-full px-3 py-1 text-xs ring-1 pointer-coarse:min-h-11 ${FOCUS}`;
  const layout = "w-full items-start justify-center px-4 pb-16 pt-20 text-stone-900";
  const body = (
    <>
      <style>{STICKY_CSS + "@keyframes planfade{from{opacity:0;transform:translateY(6px)}to{opacity:1}}"}</style>
      {still && !inRoom ? (
        <div
          aria-hidden
          className="fixed inset-[-24px] -z-10 bg-cover bg-center"
          style={{ backgroundImage: `url(${still})`, filter: "blur(7px) brightness(.42) saturate(.9)" }}
        />
      ) : null}
      {/* Scrolls with the page (never floats over the preview), and sits above the curl. */}
      <div
        className="absolute left-4 z-[80] flex flex-wrap items-center gap-2"
        style={{ top: "calc(env(safe-area-inset-top, 0px) + 16px)" }}
      >
        <button type="button" onClick={onLeave} className={`${control} bg-black/50 text-amber-50 ring-white/15 hover:bg-black/70`}>
          {inRoom ? "← Back to the room" : "← Welcome"}
        </button>
        {st.stage !== "energy" || st.session ? (
          confirmStart ? (
            <span className="flex items-center gap-1.5 rounded-full bg-black/60 py-0.5 pl-3 pr-1 text-xs text-amber-50">
              Start over? Your answers go.
              <button
                type="button"
                autoFocus
                onClick={() => setConfirmStart(false)}
                className={`${control} bg-amber-100 text-stone-900 ring-transparent`}
              >
                Keep
              </button>
              <button
                type="button"
                onClick={() => (setConfirmStart(false), pad.startOver())}
                className={`${control} text-amber-50 ring-white/25`}
              >
                Start over
              </button>
            </span>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmStart(true)}
              className={`${control} bg-black/35 text-amber-50/90 ring-white/10 hover:bg-black/60`}
            >
              Start over
            </button>
          )
        ) : null}
      </div>

      <div className="flex w-full max-w-6xl flex-col items-center gap-6 lg:flex-row lg:items-start lg:justify-center">
        <div className="flex flex-col items-center">
          <PlanningSheet pad={pad} level={level} onBuild={build} landing={landing} />
          {/* Clear of the pad's edges underneath (they sit up to 12px out). */}
          <p className="mt-6 max-w-[400px] text-center text-[12px] leading-snug text-amber-100/85">
            🔒 {PRIVACY}{" "}
            <a href="/privacy" target="_blank" className="underline underline-offset-2 hover:text-amber-50">
              Privacy
            </a>
          </p>
        </div>

        <AnsweredStack stack={answeredOf(st)} onPick={pad.goBack} />

        <PlanSoFar planned={shown} unsure={unsure} rough={lowDay && !st.roughOff} waiting={!answered && !shown.length} kept={!!kept} />
      </div>
    </>
  );
  if (!inRoom) return <main className={`relative isolate flex min-h-screen bg-[#120e0b] ${layout}`}>{body}</main>;
  return (
    <dialog
      ref={dialog}
      aria-label="Planning"
      // Fills the screen and scrolls, over the room's blur; the UA's dialog box styles are reset.
      className={`fixed inset-0 m-0 h-full max-h-none w-full max-w-none overflow-y-auto border-0 bg-transparent open:flex backdrop:bg-black/55 backdrop:backdrop-blur-md ${layout}`}
      onCancel={(e) => {
        e.preventDefault();
        // Escape steps back one layer: out of "Start over?", out of a box with words in it
        // (typed answers aren't saved yet), then out of the pad.
        const a = document.activeElement;
        if (confirmStart) setConfirmStart(false);
        else if ((a instanceof HTMLTextAreaElement || a instanceof HTMLInputElement) && a.value.trim()) a.blur();
        else onLeave();
      }}
    >
      {body}
    </dialog>
  );
}

/** A sheet's body: it scrolls when it must, and fades at the bottom while there's more below. */
function ScrollBody({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // A sticky Next row says there's more itself, and the fade would dim it.
    const check = () => setMore(el.scrollHeight - el.scrollTop - el.clientHeight > 4 && !el.querySelector(".pad-go"));
    check();
    el.addEventListener("scroll", check, { passive: true });
    const ro = new ResizeObserver(check);
    ro.observe(el);
    for (const c of el.children) ro.observe(c);
    return () => {
      el.removeEventListener("scroll", check);
      ro.disconnect();
    };
  });
  return (
    <div
      ref={ref}
      className={`mt-3 flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto pb-1 ${more ? "[mask-image:linear-gradient(to_bottom,#000_calc(100%-28px),transparent)]" : ""}`}
    >
      {children}
    </div>
  );
}

/** The sheet on the pad, the pad's edges under it, and the last sheet curling away. */
function PadSheet({
  sheetKey,
  color,
  w,
  h,
  title,
  body,
  footer,
  progress,
}: {
  sheetKey: string;
  color: PaperColor;
  w: number;
  h: number;
  title: string;
  body: ReactNode;
  footer: ReactNode;
  progress: string;
}) {
  const [curl, setCurl] = useState<{ key: string; color: PaperColor; title: string } | null>(null);
  const [prev, setPrev] = useState({ key: sheetKey, color, title });
  if (prev.key !== sheetKey) {
    // A new sheet: the one before curls away (unless it was the thinking sheet).
    if (prev.title !== "…") setCurl({ key: prev.key, color: prev.color, title: prev.title });
    setPrev({ key: sheetKey, color, title });
  } else if (prev.title !== title || prev.color !== color) {
    setPrev({ key: sheetKey, color, title });
  }
  // A new question takes the focus, so the keyboard and screen readers land on it.
  const heading = useRef<HTMLHeadingElement>(null);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    heading.current?.focus({ preventScroll: true });
  }, [sheetKey]);
  return (
    <div className="relative" style={{ width: w, height: h }}>
      {[3, 2, 1].map((d) => (
        <div
          key={d}
          aria-hidden
          className="absolute inset-0"
          style={{
            transform: `translate(${d * 3}px, ${d * 4}px) rotate(${tiltFor(`u${d}`) * 0.8}deg)`,
            filter: `brightness(${1 - d * 0.04})`,
          }}
        >
          <Paper color={COLORS[d % COLORS.length]!} width={w} minHeight={h}>
            <div style={{ height: h - 36 }} />
          </Paper>
        </div>
      ))}
      <div className="absolute inset-0 z-10" style={{ transform: `rotate(${tiltFor(sheetKey) * 0.4}deg)` }}>
        <Paper color={color} label="planning" width={w} minHeight={h}>
          <div style={{ height: h - 36, "--sheet-bg": PAPER[color].bg } as CSSProperties} className="flex flex-col">
            <div className="mb-1 flex justify-end text-[12px] opacity-80" aria-live="polite">
              {progress}
            </div>
            {/* Focus moves here with each new question, so it's read once; no live region as well. */}
            <h2 ref={heading} tabIndex={-1} className="text-balance font-serif text-[22px] leading-tight outline-none">
              {title}
            </h2>
            <ScrollBody>{body}</ScrollBody>
            {footer ? (
              <div className="mt-2 flex shrink-0 items-center justify-between border-t border-black/10 pt-1.5">{footer}</div>
            ) : null}
          </div>
        </Paper>
      </div>
      {curl ? (
        <CurlingSheet key={curl.key} color={curl.color} w={w} h={h} onGone={() => setCurl(null)}>
          <h2 className="mt-4 text-balance font-serif text-[22px] leading-tight">{curl.title}</h2>
        </CurlingSheet>
      ) : null}
    </div>
  );
}
