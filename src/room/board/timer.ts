/**
 * Sticky kinds made by hand: the Timer's state and its pure math, and the
 * starters for checklist and table stickies. No React and no DOM.
 *
 * A Timer stores *when it ends*, not seconds left, so it keeps running while
 * the page is busy or closed and is right again after a reload.
 */

export const TIMER_MIN = 1;
export const TIMER_MAX = 180;
export const TIMER_PRESETS = [5, 15, 25, 50] as const;
const TIMER_DEFAULT = 25;

export interface TimerState {
  /** The set length, in minutes (1–180). */
  minutes: number;
  /** Epoch ms when a running timer ends; null when stopped or paused. */
  endsAt: number | null;
  /** Time left when paused; null when stopped or running. */
  leftMs: number | null;
  /** Finished: the choice of what next shows until one is made. */
  done: boolean;
  /** Finished and touched: the chime and the glow stop, the choice stays. */
  seen?: boolean;
  /** On a break: the focus length to go back to (absent otherwise). */
  breakFor?: number;
  /**
   * Epoch ms when it ran out. Kept while finished, and while the student
   * keeps going past the end (the clock then counts up from here).
   */
  endedAt: number | null;
}

/** `over`: finished, and the student chose to keep going (the clock counts up). */
export type TimerPhase = "stopped" | "running" | "paused" | "done" | "over";

/** The quiet heads-up comes this long before the end… */
export const HEADS_UP_MS = 2 * 60_000;
/** …on timers at least this long (on a shorter one it would come too early to help). */
const HEADS_UP_MIN_MINUTES = 5;

const clampMinutes = (m: number) => Math.min(TIMER_MAX, Math.max(TIMER_MIN, Math.round(m)));

export function makeTimer(minutes = TIMER_DEFAULT): TimerState {
  return { minutes: clampMinutes(minutes), endsAt: null, leftMs: null, done: false, endedAt: null };
}

export function timerPhase(t: TimerState, now: number): TimerPhase {
  if (t.done || (t.endsAt !== null && now >= t.endsAt)) return "done";
  if (t.endsAt !== null) return "running";
  if (t.leftMs !== null) return "paused";
  if (t.endedAt !== null) return "over";
  return "stopped";
}

/** Running, near the end, on a timer long enough to want a heads-up. */
export function inHeadsUp(t: TimerState, now: number): boolean {
  return timerPhase(t, now) === "running" && t.minutes >= HEADS_UP_MIN_MINUTES && remainingMs(t, now) <= HEADS_UP_MS;
}

/** How long the student has kept going past the end (0 unless `over`). */
export function overMs(t: TimerState, now: number): number {
  if (t.done || t.endsAt !== null || t.leftMs !== null || t.endedAt === null) return 0;
  return Math.max(0, now - t.endedAt);
}

/** Milliseconds left on the clock (the full length when stopped). */
export function remainingMs(t: TimerState, now: number): number {
  if (t.done) return 0;
  if (t.endsAt !== null) return Math.max(0, t.endsAt - now);
  if (t.leftMs !== null) return t.leftMs;
  return t.minutes * 60_000;
}

/** Start from the full length, or resume from where it was paused. */
export function startTimer(t: TimerState, now: number): TimerState {
  const left = t.leftMs ?? t.minutes * 60_000;
  return { ...t, endsAt: now + left, leftMs: null, done: false, endedAt: null };
}

export function pauseTimer(t: TimerState, now: number): TimerState {
  if (t.endsAt === null) return t;
  return { ...t, endsAt: null, leftMs: Math.max(0, t.endsAt - now) };
}

/** Back to the full length, stopped; a break ends, back to the focus length. */
export function resetTimer(t: TimerState): TimerState {
  return { minutes: t.breakFor ?? t.minutes, endsAt: null, leftMs: null, done: false, endedAt: null };
}

/** A finished timer, touched: it stops chiming and glowing, and still offers the choice. */
export function seeTimer(t: TimerState): TimerState {
  return t.done && !t.seen ? { ...t, seen: true } : t;
}

/** How long a break lasts after a focus block: 5 minutes, or 10 after a long one. */
export const breakMinutes = (focus: number) => (focus >= 45 ? 10 : 5);

/** "Take a break": a break counts down now, and remembers the focus length to go back to. */
export function takeBreak(t: TimerState, now: number): TimerState {
  const focus = t.breakFor ?? t.minutes;
  const minutes = breakMinutes(focus);
  return { minutes, endsAt: now + minutes * 60_000, leftMs: null, done: false, endedAt: null, breakFor: focus };
}

/** "Back to it" after a break: the focus timer starts again at its length. */
export function backToFocus(t: TimerState, now: number): TimerState {
  return startTimer(resetTimer(t), now);
}

/** Change the length; only while stopped. */
export function setTimerMinutes(t: TimerState, minutes: number): TimerState {
  if (t.endsAt !== null || t.leftMs !== null || t.endedAt !== null) return t;
  return { ...t, minutes: clampMinutes(minutes) };
}

/** The timer without its "touched" mark (a newly finished timer chimes again). */
function unseen(t: TimerState): TimerState {
  const out = { ...t };
  delete out.seen;
  return out;
}

export function finishTimer(t: TimerState): TimerState {
  return { ...unseen(t), endsAt: null, leftMs: null, done: true, endedAt: t.endsAt ?? t.endedAt };
}

/**
 * "Keep going": carry on past the end. The glow stops and the clock counts up
 * from when it ran out (from now, for a timer finished before that was kept).
 */
export function keepGoing(t: TimerState, now: number): TimerState {
  if (!t.done) return t;
  return { ...unseen(t), endsAt: null, leftMs: null, done: false, endedAt: t.endedAt ?? now };
}

/** A stored timer, or a fresh default when it can't be trusted. */
export function sanitizeTimer(raw: unknown): TimerState {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  const minutes = clampMinutes(n(r.minutes) ?? TIMER_DEFAULT);
  const rawEnd = n(r.endsAt);
  const endsAt = rawEnd !== null && rawEnd > 0 ? rawEnd : null;
  const leftMs = n(r.leftMs);
  const rawEnded = n(r.endedAt);
  return {
    minutes,
    endsAt,
    // Paused time only counts when it isn't also running.
    leftMs: endsAt === null && leftMs !== null ? Math.min(Math.max(0, leftMs), TIMER_MAX * 60_000) : null,
    done: r.done === true,
    // Only a stopped clock can be finished or past its end.
    endedAt: endsAt === null && rawEnded !== null && rawEnded > 0 ? rawEnded : null,
    ...(r.done === true && r.seen === true ? { seen: true } : {}),
    ...(n(r.breakFor) !== null ? { breakFor: clampMinutes(n(r.breakFor)!) } : {}),
  };
}

/** "25:00", or "1:05:00" past an hour. */
export function formatClock(ms: number): string {
  const total = Math.ceil(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const two = (x: number) => String(x).padStart(2, "0");
  return h ? `${h}:${two(m)}:${two(s)}` : `${two(m)}:${two(s)}`;
}

// --- Starters ----------------------------------------------------------------

/** A checklist sticky starts on its first, empty item. */
export const CHECKLIST_STARTER = "- [ ] ";

export const TABLE_MAX_COLS = 6;
export const TABLE_MAX_ROWS = 8;

/**
 * An empty GFM table, `cols` wide and `rows` tall (the first row is the
 * header, labelled A, B, C…). Sizes are clamped to 1–6 columns, 1–8 rows.
 */
export function tableMarkdown(cols: number, rows: number): string {
  const c = Math.min(TABLE_MAX_COLS, Math.max(1, Math.round(cols)));
  const r = Math.min(TABLE_MAX_ROWS, Math.max(1, Math.round(rows)));
  const line = (cells: string[]) => `| ${cells.join(" | ")} |`;
  const header = line(Array.from({ length: c }, (_, i) => String.fromCharCode(65 + i)));
  const rule = line(Array.from({ length: c }, () => "---"));
  const body = Array.from({ length: r - 1 }, () => line(Array.from({ length: c }, () => " ")));
  return [header, rule, ...body].join("\n");
}

/** A sticky big enough to show a table of that size. */
export function tableStickySize(cols: number, rows: number): { w: number; h: number } {
  return { w: Math.min(480, 64 + cols * 56), h: Math.min(480, 72 + rows * 28) };
}
