/**
 * The Board's data model: what a sticky is, the limits, and the pure helpers
 * (sanitizing stored data, the rotation snap, ticking task-list items).
 * No React and no DOM, so all of it is unit-tested.
 */

import { PAPER_COLORS, tiltFor, type PaperColor } from "../paper";
import { isEmptyHand, sanitizeHand, sanitizeLook, type HandSettings } from "../vibeSettings";
import { sanitizeCountdown, type CountdownState } from "./countdown";
import { sanitizeTimer, type TimerState } from "./timer";
import { sanitizeJam, type JamSound } from "./jam";

export const STORAGE_KEY = "cozytopia.board.v1";
export const MAX_STICKIES = 50;
export const MAX_CHARS = 2000;
export const MAX_BYTES = 256 * 1024;
export const MIN_SIZE = 140;
export const MAX_SIZE = 480;
/**
 * The most a sticky may be stored at. A phone draws the Board at about half
 * size, so its stickies may grow up to its own screen width (see the Board's
 * size limit); a desktop still stops at MAX_SIZE.
 */
export const MAX_STORED = 960;
export const DEFAULT_W = 220;
export const DEFAULT_H = 200;
/** Within this many degrees of a right angle, rotation snaps to it. */
const SNAP_DEG = 4;

/**
 * `vibe`: the one permanent sticky holding the scene prompt. `timer`: counts
 * down minutes for a study block (its label is `text`). `countdown`: counts
 * days to dated events (its title is `text`). `jam`: the listener's Jam (keys,
 * no text; at most one on a Board). `study`: everything else (markdown).
 */
type StickyKind = "vibe" | "study" | "timer" | "countdown" | "jam";
/** Who wrote it. Model-written stickies arrive from the streamed program. */
type StickyOrigin = "user" | "model";

/** Which part of a Planning session's System a sticky delivers (see `src/planning/system.ts`). */
export type PlanPart = "today" | "deadline" | "breakdown" | "focus" | "focus-note" | "routine" | "reference" | "capture" | "reset";
const PLAN_PARTS: readonly PlanPart[] = [
  "today",
  "deadline",
  "breakdown",
  "focus",
  "focus-note",
  "routine",
  "reference",
  "capture",
  "reset",
];

/** How much a System carries for the student (see `src/planning/system.ts`). */
export type PlanLevel = "Carried" | "Shared" | "Owned";
export const PLAN_LEVELS: readonly PlanLevel[] = ["Carried", "Shared", "Owned"];

/** The level as the student sees it: a choice, not a grade, in their own voice. */
export const LEVEL_SAY: Record<PlanLevel, string> = {
  Carried: "Keep track of most of it for me",
  Shared: "Let's share it",
  Owned: "I'll lead, back me up",
};

/** What a System sticky carries beyond its text. */
export interface PlanMeta {
  part: PlanPart;
  /** One factual sentence on how it helps, shown as a small footer (written by code, editable). */
  why?: string;
  /** The why line is tucked away. */
  tucked?: boolean;
  /** What's enough on a rough day (Today, a Routine, the Focus block's note). */
  lowDay?: string;
  /** Today only: tomorrow's first step; Start fresh makes it the first Must. */
  tomorrow?: string;
  /** The Focus block's timer: its usual length, back when the rough day ends. */
  minutes?: number;
  /** The local date the System was built (Today's tomorrow line moves up after it). */
  day?: string;
  /** The Weekly reset only: the level the System was built at. Display only. */
  level?: PlanLevel;
}

export interface BoardSticky {
  id: string;
  kind: StickyKind;
  origin: StickyOrigin;
  /** Markdown, at most MAX_CHARS. */
  text: string;
  color: PaperColor;
  /** Top-left corner, in % of the Board, so stickies stay on screen at any window size. */
  x: number;
  y: number;
  /** Size in px (browser zoom scales stickies; the Room stays put). */
  w: number;
  h: number;
  /** Degrees, (-180, 180]. */
  rotation: number;
  /**
   * Delivered by a Recorded stream and not touched since: never saved, and
   * swept when the room changes. Any edit by the user clears it.
   */
  temporary?: boolean;
  /** The request slip only: the room settings you set by hand on its back. */
  settings?: HandSettings;
  /** The request slip only: where the room is panned to on a narrow screen (see `Look`). */
  look?: number;
  /** Timer stickies only. */
  timer?: TimerState;
  /** Countdown stickies only. */
  countdown?: CountdownState;
  /** Jam stickies only: how it sounds. */
  jam?: JamSound;
  /** Part of a System the Planning session built. */
  plan?: PlanMeta;
  /**
   * The Room it arrived with or was written in (see `roomKeyOf` in delivery):
   * a Room link carries the Stickies of the Room on screen.
   */
  room?: string;
  /** Arrived in a Room link: labelled "from a friend", through edits. */
  fromLink?: true;
}

/** The longest Room stamp kept. */
const MAX_ROOM_KEY = 80;

export const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const num = (v: unknown, lo: number, hi: number, fallback: number) =>
  typeof v === "number" && Number.isFinite(v) ? clamp(v, lo, hi) : fallback;

export const truncate = (s: string) => (s.length > MAX_CHARS ? s.slice(0, MAX_CHARS) : s);

export function newId(): string {
  return `s-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/** The quick scene a sticky came from (its id is `scene:<scene>:<statement>`), or null for any other sticky. */
export const sceneOf = (id: string): string | null => /^scene:([^:]+):/.exec(id)?.[1] ?? null;

/** Fold any angle into (-180, 180]. */
export function normalizeAngle(a: number): number {
  if (a > -180 && a <= 180) return a; // already folded: no float drift
  let x = ((a % 360) + 360) % 360;
  if (x > 180) x -= 360;
  return x === -180 ? 180 : x;
}

/** Snap to 0/90/180/270° when within SNAP_DEG, Canva-style. */
export function snapAngle(a: number): { angle: number; snapped: boolean } {
  const x = normalizeAngle(a);
  for (const t of [-180, -90, 0, 90, 180]) {
    if (Math.abs(x - t) <= SNAP_DEG) return { angle: normalizeAngle(t), snapped: true };
  }
  return { angle: x, snapped: false };
}

const TASK = /^(\s*(?:[-*+]|\d+[.)])\s+)\[( |x|X)\]/;

/** Tick or untick the task-list item on `line` (0-based). Other lines are untouched. */
export function toggleTask(text: string, line: number): string {
  const lines = text.split("\n");
  const l = lines[line];
  if (l === undefined) return text;
  const m = TASK.exec(l);
  if (!m) return text;
  lines[line] = `${m[1]}[${m[2] === " " ? "x" : " "}]${l.slice(m[0].length)}`;
  return lines.join("\n");
}

/** Once a week on a rough day: it waits. */
export const RESET_ROUGH = "not today, it keeps till next week";

/** Today's nearest "This week" line ("Tue, Dec 15 · Bio quiz"), as "Bio quiz · Tue, Dec 15". */
export function soonOf(text: string): string | null {
  const m = /^\s*-\s+(\w{3}, \w{3} \d{1,2})\s+·\s+(.+)$/m.exec(text);
  return m ? `${m[2]!.trim()} · ${m[1]}` : null;
}

/**
 * What a sticky leads with on a rough day: for a generic low-day line ("Only
 * the first Must", "Only the first step") the first task itself, so the one
 * small thing is in sight, not a rule about it; otherwise the line as written.
 */
export function roughDayLead(text: string, lowDay: string): { task: { line: number; text: string } } | { say: string } {
  if (/^only the first (must|step|one|thing)\b/i.test(lowDay.trim())) {
    const lines = text.split("\n");
    const line = lines.findIndex((l) => /^\s*[-*+]\s+\[[ xX]\]\s+\S/.test(l));
    if (line >= 0) return { task: { line, text: lines[line]! } };
  }
  return { say: lowDay };
}

/** How many task-list items are ticked. */
export function tickedCount(text: string): number {
  return text.split("\n").filter((l) => TASK.exec(l)?.[2].toLowerCase() === "x").length;
}

/**
 * "Start fresh": untick every task-list item, so a Routine or Reset checklist
 * can be done again. Nothing else changes, and nothing records that it was done.
 */
export function untickAll(text: string): string {
  return text
    .split("\n")
    .map((l) => {
      const m = TASK.exec(l);
      return m && m[2] !== " " ? `${m[1]}[ ]${l.slice(m[0].length)}` : l;
    })
    .join("\n");
}

export function makeSticky(patch: Partial<BoardSticky> = {}): BoardSticky {
  const id = patch.id ?? newId();
  return {
    id,
    kind: "study",
    origin: "user",
    text: "",
    color: "butter",
    x: 30,
    y: 25,
    w: DEFAULT_W,
    h: DEFAULT_H,
    rotation: Math.round(tiltFor(id) * 10) / 10,
    ...patch,
  };
}

/** Empty: the slip shows a placeholder, so nothing sendable is pre-filled. */
export const DEFAULT_VIBE_TEXT = "";

export function makeVibe(text = DEFAULT_VIBE_TEXT): BoardSticky {
  return makeSticky({ id: "vibe", kind: "vibe", color: "lavender", text, x: 3, y: 12, w: 230, h: 180 });
}

/** Exactly one Vibe sticky, first. Extra ones become study stickies (nothing is lost). */
export function ensureOneVibe(list: BoardSticky[]): BoardSticky[] {
  let seen = false;
  const out = list.map((s) => {
    if (s.kind !== "vibe") return s;
    if (seen) return { ...s, kind: "study" as const };
    seen = true;
    return s;
  });
  return seen ? out : [makeVibe(), ...out];
}

/** At most one Jam sticky: the first is kept, any other dropped (a Jam has nothing to lose). */
export function dropExtraJams(list: BoardSticky[]): BoardSticky[] {
  const first = list.find((s) => s.kind === "jam");
  return first ? list.filter((s) => s.kind !== "jam" || s === first) : list;
}

/** A Board's shape rules in one place: one Vibe sticky, first, and at most one Jam. */
export const normalizeBoard = (list: BoardSticky[]): BoardSticky[] => ensureOneVibe(dropExtraJams(list));

/** One stored sticky, or null when it can't be trusted. Numbers are clamped. */
export function sanitizeSticky(raw: unknown): BoardSticky | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== "string" || r.id.length === 0 || r.id.length > 64) return null;
  const kind: StickyKind = r.kind === "vibe" || r.kind === "timer" || r.kind === "countdown" || r.kind === "jam" ? r.kind : "study";
  const text = kind === "jam" ? "" : truncate(typeof r.text === "string" ? r.text : "");
  return {
    id: r.id,
    kind,
    origin: r.origin === "model" ? "model" : "user",
    text,
    color: PAPER_COLORS.includes(r.color as PaperColor) ? (r.color as PaperColor) : "butter",
    x: num(r.x, 0, 95, 10),
    y: num(r.y, 0, 95, 10),
    w: num(r.w, MIN_SIZE, MAX_STORED, DEFAULT_W),
    h: num(r.h, MIN_SIZE, MAX_STORED, DEFAULT_H),
    rotation: normalizeAngle(num(r.rotation, -1e6, 1e6, 0)),
    ...vibeSettingsOf(kind, r.settings),
    ...vibeLookOf(kind, r.look),
    ...(kind === "timer" ? { timer: sanitizeTimer(r.timer) } : {}),
    ...(kind === "countdown" ? { countdown: sanitizeCountdown(r.countdown) } : {}),
    ...(kind === "jam" ? { jam: sanitizeJam(r.jam) } : {}),
    ...planOf(r.plan),
    ...(typeof r.room === "string" && r.room && r.room.length <= MAX_ROOM_KEY ? { room: r.room } : {}),
    ...(r.fromLink === true ? { fromLink: true as const } : {}),
  };
}

const line = (v: unknown, max = 200) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined);

/** A stored System sticky's extras, or nothing when they can't be trusted. */
function sanitizePlan(raw: unknown): PlanMeta | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (!PLAN_PARTS.includes(r.part as PlanPart)) return null;
  const out: PlanMeta = { part: r.part as PlanPart };
  const why = line(r.why),
    lowDay = line(r.lowDay),
    tomorrow = line(r.tomorrow);
  if (why) out.why = why;
  if (r.tucked === true) out.tucked = true;
  if (lowDay) out.lowDay = lowDay;
  if (tomorrow) out.tomorrow = tomorrow;
  if (typeof r.minutes === "number" && Number.isFinite(r.minutes)) out.minutes = clamp(Math.round(r.minutes), 1, 180);
  if (typeof r.day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(r.day)) out.day = r.day;
  if (PLAN_LEVELS.includes(r.level as PlanLevel)) out.level = r.level as PlanLevel;
  return out;
}

function planOf(raw: unknown): { plan?: PlanMeta } {
  const plan = sanitizePlan(raw);
  return plan ? { plan } : {};
}

function vibeSettingsOf(kind: StickyKind, raw: unknown): { settings?: HandSettings } {
  if (kind !== "vibe") return {};
  const settings = sanitizeHand(raw);
  return isEmptyHand(settings) ? {} : { settings };
}

function vibeLookOf(kind: StickyKind, raw: unknown): { look?: number } {
  const look = kind === "vibe" ? sanitizeLook(raw) : null;
  return look === null ? {} : { look };
}

/** A stored Board (JSON text), or null when there's nothing usable. */
export function parseBoard(json: string | null): BoardSticky[] | null {
  if (!json || byteLength(json) > MAX_BYTES) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return null;
  }
  const items = (parsed as { stickies?: unknown } | null)?.stickies;
  if (!Array.isArray(items)) return null;
  const ids = new Set<string>();
  const out: BoardSticky[] = [];
  for (const item of items) {
    const s = sanitizeSticky(item);
    if (!s || ids.has(s.id)) continue;
    ids.add(s.id);
    out.push(s);
    if (out.length >= MAX_STICKIES) break;
  }
  return normalizeBoard(out);
}

/** Temporary stickies are left out: they never reach storage. */
export function serializeBoard(list: readonly BoardSticky[]): string {
  return JSON.stringify({
    v: 1,
    stickies: list
      .filter((s) => !s.temporary)
      .map((s) => {
        const out: BoardSticky = { ...s, text: truncate(s.text) };
        delete out.temporary;
        return out;
      }),
  });
}

export function byteLength(s: string): number {
  return new TextEncoder().encode(s).length;
}

/** A rectangle in % of the Board. */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The area two rectangles share; 0 if they don't meet. */
export const overlapArea = (a: Rect, b: Rect) =>
  Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

/**
 * A spot for a new sticky that overlaps the others (and anything `avoid`
 * scores, such as window glass) as little as possible, given the Board's size
 * in px. `others` are extra rectangles to keep clear, in % (e.g. reserved spots).
 */
export function freeSpot(
  list: readonly BoardSticky[],
  boardW: number,
  boardH: number,
  opts: { others?: readonly Rect[]; avoid?: (r: Rect) => number; size?: { w: number; h: number } } = {},
): { x: number; y: number } {
  // A spot must fit a default sticky; overlap is scored at `size` (a tall one may hang lower).
  const fitW = (DEFAULT_W / boardW) * 100;
  const fitH = (DEFAULT_H / boardH) * 100;
  const w = ((opts.size?.w ?? DEFAULT_W) / boardW) * 100;
  const h = ((opts.size?.h ?? DEFAULT_H) / boardH) * 100;
  const rects: Rect[] = [
    // The request slip is docked (and marked keep-clear), not placed.
    ...list.filter((s) => s.kind !== "vibe").map((s) => ({ x: s.x, y: s.y, w: (s.w / boardW) * 100, h: (s.h / boardH) * 100 })),
    ...(opts.others ?? []),
  ];
  const overlap = (x: number, y: number) =>
    rects.reduce((sum, r) => {
      const ox = Math.max(0, Math.min(x + w, r.x + r.w) - Math.max(x, r.x));
      const oy = Math.max(0, Math.min(y + h, r.y + r.h) - Math.max(y, r.y));
      return sum + ox * oy;
    }, 0);
  let best = { x: 30, y: 25 },
    bestScore = Infinity;
  for (const y of [14, 36, 58, 25, 47]) {
    for (const x of [24, 40, 56, 72, 8, 32, 48, 64, 80]) {
      if (x + fitW > 99 || y + fitH > 99) continue;
      // Glass counts double: a sticky over the window hides the weather.
      const score = overlap(x, y) + 2 * (opts.avoid?.({ x, y, w, h }) ?? 0);
      if (score < bestScore - 1e-9) {
        best = { x, y };
        bestScore = score;
      }
    }
  }
  return best;
}

/** Tidy's gap between stickies, in px. */
const TIDY_GAP = 16;

/**
 * Tidy the Board: every sticky but the request slip goes straight (0°) and into
 * rows by its real size, in order, top-aligned with even gaps, wrapping at the
 * Board's width and stepping around anything `avoid` scores (the glass, the page
 * chrome). One that finds no clear place falls back to the free-spot search.
 * The request slip stays where it's docked. Returns new positions by id.
 */
export function tidyLayout(
  list: readonly BoardSticky[],
  boardW: number,
  boardH: number,
  avoid?: (r: Rect) => number,
): Record<string, { x: number; y: number; rotation: number }> {
  const out: Record<string, { x: number; y: number; rotation: number }> = {};
  const placed: Rect[] = [];
  const gx = (TIDY_GAP / boardW) * 100;
  const gy = (TIDY_GAP / boardH) * 100;
  const margin = 2;
  const step = 1;
  const clashes = (r: Rect) =>
    (avoid?.(r) ?? 0) > 0 ||
    placed.some(
      (p) => r.x < p.x + p.w + gx * 0.5 && p.x < r.x + r.w + gx * 0.5 && r.y < p.y + p.h + gy * 0.5 && p.y < r.y + r.h + gy * 0.5,
    );
  let x = margin;
  let y = margin;
  let rowH = 0;
  for (const s of list) {
    if (s.kind === "vibe") continue;
    const w = (s.w / boardW) * 100;
    const h = (s.h / boardH) * 100;
    let spot: { x: number; y: number } | null = null;
    while (y + h <= 100 - margin) {
      if (x + w > 100 - margin) {
        y += rowH ? rowH + gy : step;
        x = margin;
        rowH = 0;
        continue;
      }
      const r = { x, y, w, h };
      if (!clashes(r)) {
        spot = { x, y };
        x += w + gx;
        rowH = Math.max(rowH, h);
        break;
      }
      x += step;
    }
    if (!spot) {
      // No clear place in the rows: the old search, which keeps overlap to a minimum.
      const others = placed.map((r) => ({ ...r }));
      spot = freeSpot([], boardW, boardH, { others, avoid });
    }
    out[s.id] = { ...spot, rotation: 0 };
    placed.push({ ...spot, w, h });
  }
  return out;
}

const PART_LABEL: Record<PlanPart, string> = {
  today: "today",
  deadline: "coming up",
  breakdown: "steps",
  focus: "focus block",
  "focus-note": "focus block",
  routine: "routine",
  reference: "reference",
  capture: "loose ends",
  reset: "once a week",
};

/** What a sticky is called, for its accessible label and the library. */
export function stickyLabel(
  s: Pick<BoardSticky, "kind" | "origin" | "temporary" | "fromLink"> & { plan?: Pick<PlanMeta, "part"> },
): string {
  if (s.plan) return PART_LABEL[s.plan.part];
  if (s.kind === "vibe") return "vibe";
  if (s.kind === "timer" || s.kind === "countdown" || s.kind === "jam") return s.kind;
  if (s.fromLink) return "from a friend";
  if (s.origin === "user") return "my sticky";
  return s.temporary ? "scene sticky" : "study sticky";
}

/** A sticky in a few words: its heading or first line. */
export function stickyHeadline(s: BoardSticky): string {
  const first = s.text
    .split("\n")
    .map((l) =>
      l
        .replace(/^\s*#+\s*/, "")
        .replace(/^\s*([-*+]|\d+[.)])\s+(\[[ xX]\]\s*)?/, "")
        .replace(/[*_`]/g, "")
        .trim(),
    )
    .find(Boolean);
  const words = first ?? stickyLabel(s);
  const short = words.length > 44 ? `${words.slice(0, 43)}…` : words;
  return s.kind === "timer" && s.timer ? `${short} · ${s.timer.minutes} min` : short;
}

/** The tilts the touch Tilt handle steps through, one tap each: a sticky's usual range, level in the middle. */
const TILTS = [-8, -4, 0, 4, 8] as const;
/** The next tilt after this rotation, back to the first after the last. */
export const nextTilt = (rotation: number): number => TILTS.find((t) => t > normalizeAngle(rotation) + 0.5) ?? TILTS[0];
