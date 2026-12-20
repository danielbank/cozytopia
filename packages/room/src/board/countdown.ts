/**
 * The Countdown sticky's state and its pure day math. No React and no DOM.
 *
 * A Countdown counts whole days to dated events (an exam, a deadline) by the
 * user's own calendar: dates are plain `YYYY-MM-DD` strings compared as
 * calendar days, so midnight, time zones and daylight saving never shift a
 * count. "Today" is the device's local date, never the Room's time zone.
 *
 * An event may have no date yet (`date: ""`): a name typed before its date,
 * kept so nothing the user wrote is lost. It never counts, and it's listed as
 * "no date yet".
 */

export const COUNTDOWN_MAX_EVENTS = 8;
export const COUNTDOWN_LABEL_MAX = 60;

export interface CountdownEvent {
  label: string;
  /** A calendar date, `YYYY-MM-DD`, or "" when it has no date yet. */
  date: string;
  /**
   * A plan's start row only: the day the thing is due (`date` is when to
   * start). Kept so a new plan never mistakes the start day for the due day.
   */
  due?: string;
}

export interface CountdownState {
  /** At most COUNTDOWN_MAX_EVENTS, in date order (ties keep their order). */
  events: CountdownEvent[];
}

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Days since the epoch for a real calendar date, or null. */
function dayNumber(date: string): number | null {
  const m = DATE_RE.exec(date);
  if (!m) return null;
  const y = Number(m[1]),
    mo = Number(m[2]),
    d = Number(m[3]);
  const ms = Date.UTC(y, mo - 1, d);
  const back = new Date(ms);
  // Rejects 2026-02-30 and friends (Date.UTC would roll them over).
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) return null;
  return Math.round(ms / 86_400_000);
}

export const isCalendarDate = (date: unknown): date is string => typeof date === "string" && dayNumber(date) !== null;

const pad = (n: number) => String(n).padStart(2, "0");

/** The device's local calendar date, `YYYY-MM-DD`. */
export function localDate(now: Date): string {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** `date` moved by `days` (both calendar dates). */
export function addDays(date: string, days: number): string {
  const n = dayNumber(date);
  if (n === null) return date;
  const d = new Date((n + days) * 86_400_000);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** A calendar date as the face reads it: "Sat, Dec 19" (long) or "Dec 19" (short); "" with no date. */
export function dateText(date: string, long: boolean): string {
  const n = dayNumber(date);
  if (n === null) return "";
  const d = new Date(n * 86_400_000);
  const short = `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
  return long ? `${WEEKDAYS[d.getUTCDay()]}, ${short}` : short;
}

/** Whole days from `today` to `date` (negative once it's past; NaN with no date). */
export function daysUntil(date: string, today: string): number {
  const a = dayNumber(date),
    b = dayNumber(today);
  return a === null || b === null ? NaN : a - b;
}

/** How a day count reads on the sticky. */
export function whenText(days: number): string {
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  if (days === -1) return "yesterday";
  return days > 1 ? `in ${days} days` : `${-days} days ago`;
}

/** Date order; events on the same day keep their order. */
function sortEvents(events: readonly CountdownEvent[]): CountdownEvent[] {
  return events
    .map((e, i) => ({ e, i, n: dayNumber(e.date) ?? Infinity }))
    .sort((a, b) => a.n - b.n || a.i - b.i)
    .map((x) => x.e);
}

const cleanLabel = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, COUNTDOWN_LABEL_MAX) : "");

/**
 * Events from anywhere (storage, the editor, the model), capped and sorted.
 * A named event whose date isn't a real one is kept with no date (nothing the
 * user typed is lost); an event with neither a name nor a date is dropped, and
 * so is an exact repeat.
 */
export function cleanEvents(raw: unknown): CountdownEvent[] {
  if (!Array.isArray(raw)) return [];
  const out: CountdownEvent[] = [];
  const seen = new Set<string>();
  for (const r of raw) {
    if (!r || typeof r !== "object") continue;
    const rec = r as Record<string, unknown>;
    const label = cleanLabel(rec.label);
    const date = isCalendarDate(rec.date) ? rec.date : "";
    if (!label && !date) continue;
    const k = `${date}|${label.toLowerCase()}`;
    if (seen.has(k)) continue;
    seen.add(k);
    const due = isCalendarDate(rec.due) && rec.due !== date ? rec.due : null;
    out.push(due ? { label, date, due } : { label, date });
    if (out.length >= COUNTDOWN_MAX_EVENTS) break;
  }
  return sortEvents(out);
}

/** Whether any event has a real date (a model's countdown lands only then). */
export const hasDatedEvent = (events: readonly CountdownEvent[]) => events.some((e) => e.date !== "");

export function makeCountdown(events: readonly CountdownEvent[] = []): CountdownState {
  return { events: cleanEvents(events) };
}

/** A stored countdown, or an empty one when it can't be trusted. */
export function sanitizeCountdown(raw: unknown): CountdownState {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return { events: cleanEvents(r.events) };
}

export interface CountdownRow extends CountdownEvent {
  days: number;
}

export interface CountdownView {
  /** The nearest upcoming event (today counts), shown large. */
  next: CountdownRow | null;
  /** The other upcoming events, in date order. */
  later: CountdownRow[];
  /** Named events with no date yet. */
  undated: CountdownRow[];
  /** Events whose day has passed, most recent first. */
  past: CountdownRow[];
}

/** What the face shows, in the order it shows it (the editor uses the same order). */
export function countdownView(c: CountdownState, today: string): CountdownView {
  const rows = sortEvents(c.events).map((e) => ({ ...e, days: daysUntil(e.date, today) }));
  const upcoming = rows.filter((r) => r.days >= 0);
  return {
    next: upcoming[0] ?? null,
    later: upcoming.slice(1),
    undated: rows.filter((r) => r.date === ""),
    past: rows.filter((r) => r.days < 0).reverse(),
  };
}

/** Events in the face's order: upcoming, then no date yet, then past. */
export function viewOrder(c: CountdownState, today: string): CountdownEvent[] {
  const v = countdownView(c, today);
  const strip = ({ label, date }: CountdownRow): CountdownEvent => ({ label, date });
  return [...(v.next ? [v.next] : []), ...v.later, ...v.undated, ...v.past].map(strip);
}

/** Drop every event whose day has passed (undated ones stay). */
export function clearPast(c: CountdownState, today: string): CountdownState {
  return { events: c.events.filter((e) => !(daysUntil(e.date, today) < 0)) };
}

/** A count as people say it: days up to two months, then weeks, then months. */
function countText(days: number): string {
  if (days >= 365) {
    const months = Math.round(days / 30.44);
    return `${months} months`;
  }
  if (days >= 60) return `${Math.round(days / 7)} weeks`;
  return days === 1 ? "1 day" : `${days} days`;
}

/** The large line: "Today", "Tomorrow", "7 days", "9 weeks". */
export const bigText = (days: number) => (days === 0 ? "Today" : days === 1 ? "Tomorrow" : countText(days));

/** A list row's count: "tomorrow", "9 days", "2 days ago". */
export function rowText(days: number): string {
  if (days < -1) return `${-days} days ago`;
  if (days <= 1) return whenText(days);
  return countText(days);
}

/**
 * A row's "when": its count, "no date yet", or for a past date "still open"
 * when the countdown is a plan's Dates (never "overdue", "late" or "behind";
 * the student clears it), else how long ago.
 */
export function rowWhen(r: { date: string; days: number }, stillOpen: boolean): string {
  if (!r.date) return "no date yet";
  return r.days < 0 && stillOpen ? "still open" : rowText(r.days);
}

/** What a screen reader hears for a countdown: the nearest event and its count. */
export function countdownSummary(c: CountdownState, title: string, today: string): string {
  const name = title.trim() ? `Countdown, ${title.trim()}` : "Countdown";
  if (!c.events.length) return `${name}: no dates yet`;
  const v = countdownView(c, today);
  const others = c.events.length - (v.next ? 1 : 0);
  const more = others > 0 ? `, and ${others} more` : "";
  if (!v.next) return `${name}: nothing coming up${more}`;
  const when = v.next.days === 0 ? "is today" : v.next.days === 1 ? "is tomorrow" : `in ${countText(v.next.days)}`;
  return `${name}: ${v.next.label || "Untitled"} ${when}${more}`;
}
