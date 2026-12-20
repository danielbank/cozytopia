"use client";

/**
 * The Countdown sticky: days left until dated events (an exam, a deadline).
 *
 * Face: the nearest upcoming event large ("7 days", "Tomorrow", "Today", with
 * its weekday and date), the other upcoming events below, then any with no
 * date yet, then past ones, with "Clear past" (undoable). On a plan's Dates a
 * past one stays in normal ink and reads "still open". "Today" is marked
 * like a highlighter stroke under the word, not an alarm. An empty countdown
 * offers a real "Add a date" button.
 *
 * Editor (double-click, ✎ or Enter): an optional title, then one row per event
 * (name and ×, then its date) in the face's order, and "Add date", up to 8.
 * Enter moves on (name → date → next row, adding one at the end); Escape or a
 * click outside the sticky finishes and hands focus back to it. A name with no
 * date yet is kept as "no date yet", never dropped. × and Clear past can be
 * undone from the Board's notice.
 *
 * Days are counted by the device's own date, re-read every minute so the
 * count turns over at midnight.
 */

import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { PAPER } from "../paper";
import type { BoardSticky } from "./model";
import { boardStore } from "./store";
import {
  COUNTDOWN_LABEL_MAX,
  COUNTDOWN_MAX_EVENTS,
  addDays,
  bigText,
  cleanEvents,
  clearPast,
  dateText,
  countdownView,
  daysUntil,
  localDate,
  makeCountdown,
  rowWhen,
  viewOrder,
  type CountdownRow,
  type CountdownState,
} from "./countdown";

// --- today, kept current ------------------------------------------------------

let today = "";
const listeners = new Set<() => void>();
let ticker: ReturnType<typeof setInterval> | null = null;
const refresh = () => {
  const next = localDate(new Date());
  if (next === today) return;
  today = next;
  listeners.forEach((f) => f());
};
function subscribeToday(cb: () => void) {
  listeners.add(cb);
  if (!ticker) {
    ticker = setInterval(refresh, 60_000);
    document.addEventListener("visibilitychange", refresh);
  }
  return () => {
    listeners.delete(cb);
    if (!listeners.size && ticker) {
      clearInterval(ticker);
      ticker = null;
      document.removeEventListener("visibilitychange", refresh);
    }
  };
}
const readToday = () => {
  if (!today) today = localDate(new Date());
  return today;
};

/** The device's local date (`YYYY-MM-DD`), updated as midnight passes. "" on the server. */
export function useLocalDate(): string {
  return useSyncExternalStore(subscribeToday, readToday, () => "");
}

// --- small pieces ---------------------------------------------------------------

const stop = (e: { stopPropagation(): void }) => e.stopPropagation();

const Icon = ({ d }: { d: string }) => (
  <svg
    aria-hidden
    width="14"
    height="14"
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d={d} />
  </svg>
);
const PLUS = "M3.5 8h9M8 3.5v9";
const CROSS = "M4.5 4.5l7 7M11.5 4.5l-7 7";

/** The sticky element around a node (to hand focus back to it). */
const stickyOf = (el: Element | null | undefined) => el?.closest<HTMLElement>(".board-sticky") ?? null;

/** Clear past events, with an Undo on the Board's notice. */
function clearPastWithUndo(s: BoardSticky, c: CountdownState, day: string): void {
  const st = boardStore.getState();
  const kept = clearPast(c, day);
  const n = c.events.length - kept.events.length;
  if (!n) return;
  st.setCountdown(s.id, kept);
  st.notify(n === 1 ? "Cleared 1 past date." : `Cleared ${n} past dates.`, () => boardStore.getState().setCountdown(s.id, c));
}

// --- face ---------------------------------------------------------------------

/** `stillOpen`: a plan's Dates, where a past date stays in normal ink and reads "still open" until cleared. */
function Row({ r, past, stillOpen = false }: { r: CountdownRow; past?: boolean; stillOpen?: boolean }) {
  const when = rowWhen(r, stillOpen);
  return (
    <li className={past && !stillOpen ? "cd-past" : r.date ? undefined : "cd-undated"}>
      <span className="cd-row-label">
        {r.label || "Untitled"}
        {r.date ? (
          <span className="cd-row-date">
            {" "}
            · {startsOn(r.label) ? "start " : ""}
            {dateText(r.date, false)}
          </span>
        ) : null}
      </span>
      <span className="cd-row-when">{when}</span>
    </li>
  );
}

function AddDateButton({ s }: { s: BoardSticky }) {
  return (
    <button
      type="button"
      className="cd-add"
      onPointerDown={stop}
      onDoubleClick={stop}
      onClick={() => boardStore.getState().setEditing(s.id)}
    >
      <Icon d={PLUS} /> Add a date
    </button>
  );
}

/** The headline: the nearest event large, or what to do when there's nothing to count. */
/** An event that's a day to start something (a Planning session's do-date: "Essay · due Jan 15"), not the day it's due. */
const startsOn = (label: string) => /^start\b/i.test(label) || /· due [A-Z][a-z]{2} \d{1,2}$/.test(label);

function Headline({ s, next, empty }: { s: BoardSticky; next: CountdownRow | null; empty: boolean }) {
  if (!next) {
    return (
      <>
        <p className="cd-none">{empty ? "No dates yet." : "Nothing coming up."}</p>
        <AddDateButton s={s} />
      </>
    );
  }
  const isToday = next.days === 0;
  const label = next.label || "Untitled";
  return (
    <div className="cd-next" title={isToday ? `${label} is today` : undefined}>
      <div className={`cd-big${isToday ? " is-today" : ""}`}>
        {/* A plan's start date ("Start Essay (due Jan 15)") counts to the start, so say so. */}
        {startsOn(label) && !isToday ? <span className="cd-start">start in </span> : null}
        <span>{bigText(next.days)}</span>
      </div>
      <div className="cd-label">
        {label}
        <span className="cd-row-date">
          {" "}
          · {startsOn(label) ? "start " : ""}
          {dateText(next.date, true)}
        </span>
      </div>
    </div>
  );
}

export function CountdownFace({ s }: { s: BoardSticky }) {
  const day = useLocalDate();
  const c = s.countdown ?? makeCountdown();
  const paper = PAPER[s.color] ?? PAPER.blush;
  const style = { "--ink": paper.ink, "--paper": paper.bg } as CSSProperties;
  const title = s.text.trim();
  if (!day) return null;
  const { next, later, undated, past } = countdownView(c, day);
  const rest = [...later.map((r) => ({ r, k: `u:${r.date}:${r.label}` })), ...undated.map((r) => ({ r, k: `n:${r.label}` }))];

  return (
    <div className="cd-face" style={style}>
      {title ? <div className="cd-title">{title}</div> : null}
      <Headline s={s} next={next} empty={!c.events.length} />
      {rest.length || past.length ? (
        <ul className="cd-list">
          {rest.map(({ r, k }) => (
            <Row key={k} r={r} />
          ))}
          {past.map((r) => (
            <Row key={`p:${r.date}:${r.label}`} r={r} past stillOpen={s.plan?.part === "deadline"} />
          ))}
        </ul>
      ) : null}
      {past.length ? (
        <button
          type="button"
          className="cd-clear"
          onPointerDown={stop}
          onDoubleClick={stop}
          onClick={(e) => {
            const el = stickyOf(e.currentTarget);
            clearPastWithUndo(s, c, day);
            el?.focus();
          }}
        >
          Clear past
        </button>
      ) : null}
    </div>
  );
}

// --- editor -------------------------------------------------------------------

/** One editable row. `auto`: its date is the suggested one, not yet chosen. */
type EditRow = { key: number; label: string; date: string; auto?: boolean };
let rowKey = 0;

/** The rows worth saving: a suggested date alone, with no name, isn't an event yet. */
const toEvents = (rows: readonly EditRow[]) => cleanEvents(rows.filter((r) => !(r.auto && !r.label.trim())));

/**
 * Edit mode. `children` (the paper colours) sit inside it, so its keys, focus
 * and click-outside handling cover them too.
 */
export function CountdownEditor({ s, onDone, children }: { s: BoardSticky; onDone: () => void; children?: ReactNode }) {
  const st = boardStore.getState();
  const day = useLocalDate() || localDate(new Date());
  const [rows, setRows] = useState<EditRow[]>(() => {
    const r = viewOrder(s.countdown ?? makeCountdown(), day).map((e) => ({ key: ++rowKey, ...e }));
    return r.length ? r : [{ key: ++rowKey, label: "", date: addDays(day, 7), auto: true }];
  });
  const root = useRef<HTMLDivElement>(null);
  const firstEmpty = useRef(!s.countdown?.events.length);
  const focusSel = useRef<string | null>(null);
  const lastRemove = useRef(0);
  const done = useRef(false);

  /** Finish editing; from the keyboard, focus goes back to the sticky. */
  const finish = (refocus: boolean) => {
    if (done.current) return;
    done.current = true;
    const el = stickyOf(root.current);
    onDone();
    if (refocus) requestAnimationFrame(() => el?.focus());
  };
  const finishRef = useRef(finish);
  useEffect(() => {
    finishRef.current = finish;
  });

  // A new countdown starts in its first row's name; an existing one in its title.
  useEffect(() => {
    const sel = firstEmpty.current ? "input[data-row-label]" : "input[data-title]";
    root.current?.querySelector<HTMLInputElement>(sel)?.focus();
  }, []);
  // After adding or removing a row, focus where the user is going next.
  useEffect(() => {
    if (!focusSel.current) return;
    root.current?.querySelector<HTMLElement>(focusSel.current)?.focus();
    focusSel.current = null;
  }, [rows]);
  // Leaving the sticky finishes: a click or focus anywhere outside it (tabbing
  // out, even from its handles), or Escape once focus has already left it.
  useEffect(() => {
    const sticky = stickyOf(root.current);
    const outside = (e: Event) => {
      if (sticky && !sticky.contains(e.target as Node)) finishRef.current(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" && (!sticky || !sticky.contains(document.activeElement))) finishRef.current(true);
    };
    window.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside);
      window.removeEventListener("keydown", key);
    };
  }, []);

  const save = (next: EditRow[]) => {
    setRows(next);
    st.setCountdown(s.id, { events: toEvents(next) });
  };
  const change = (key: number, patch: Partial<EditRow>) =>
    save(rows.map((r) => (r.key === key ? { ...r, ...patch, ...("date" in patch ? { auto: false } : {}) } : r)));
  /** A new row goes before the past ones, with a date a week out (the year already set). */
  const add = () => {
    if (rows.length >= COUNTDOWN_MAX_EVENTS) return;
    const key = ++rowKey;
    const at = rows.findIndex((r) => daysUntil(r.date, day) < 0);
    const row = { key, label: "", date: addDays(day, 7), auto: true };
    focusSel.current = `input[data-row-label="${key}"]`;
    save(at < 0 ? [...rows, row] : [...rows.slice(0, at), row, ...rows.slice(at)]);
  };
  const remove = (key: number, at: number) => {
    // A second click landing on the row that slid up isn't a second delete.
    if (at - lastRemove.current < 400) return;
    lastRemove.current = at;
    const i = rows.findIndex((r) => r.key === key);
    const gone = rows[i];
    if (!gone) return;
    const before = rows;
    const prev = s.countdown ?? makeCountdown();
    const next = rows.filter((r) => r.key !== key);
    const to = next[i] ?? next[i - 1];
    focusSel.current = to ? `input[data-row-label="${to.key}"]` : "button[data-add]";
    save(next);
    if (gone.label.trim() || (gone.date && !gone.auto)) {
      st.notify(`Removed ${gone.label.trim() ? `“${gone.label.trim()}”` : "a date"}.`, () => {
        boardStore.getState().setCountdown(s.id, prev);
        setRows(before);
      });
    }
  };

  const onKey = (e: React.KeyboardEvent) => {
    const t = e.target as HTMLElement;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      finish(true);
      return;
    }
    if (e.key !== "Enter" || t.tagName !== "INPUT") return;
    e.preventDefault();
    const go = (sel: string) => root.current?.querySelector<HTMLElement>(sel)?.focus();
    if (t.dataset.title !== undefined) {
      if (rows[0]) go(`input[data-row-label="${rows[0].key}"]`);
      return;
    }
    if (t.dataset.rowLabel) {
      go(`input[data-row-date="${t.dataset.rowLabel}"]`);
      return;
    }
    if (t.dataset.rowDate) {
      const i = rows.findIndex((r) => String(r.key) === t.dataset.rowDate);
      const after = rows[i + 1];
      if (after) go(`input[data-row-label="${after.key}"]`);
      else if (rows.length < COUNTDOWN_MAX_EVENTS) add();
      else finish(true);
    }
  };

  const firstPast = rows.findIndex((r) => daysUntil(r.date, day) < 0);
  const full = rows.length >= COUNTDOWN_MAX_EVENTS;

  return (
    <div
      ref={root}
      className="cd-editor"
      onPointerDown={stop}
      onDoubleClick={stop}
      // Capture: a date field keeps Escape and Enter to itself otherwise.
      onKeyDownCapture={onKey}
      style={{ "--ink": (PAPER[s.color] ?? PAPER.blush).ink, "--paper": (PAPER[s.color] ?? PAPER.blush).bg } as CSSProperties}
    >
      <input
        data-title
        value={s.text}
        maxLength={COUNTDOWN_LABEL_MAX}
        onChange={(e) => st.update(s.id, { text: e.target.value })}
        placeholder="Title (optional), e.g. Finals"
        aria-label="Countdown title"
        className="cd-input cd-title-input"
      />
      <ul className="cd-rows" aria-label="Dates">
        {rows.map((r, i) => {
          const undated = !!r.label.trim() && !r.date;
          return (
            <li key={r.key} className="cd-edit-row">
              {i === firstPast ? <span className="cd-divider">Past</span> : null}
              <input
                data-row-label={r.key}
                value={r.label}
                maxLength={COUNTDOWN_LABEL_MAX}
                onChange={(e) => change(r.key, { label: e.target.value })}
                placeholder="e.g. Bio exam"
                aria-label={`Event ${i + 1} name`}
                className="cd-input"
              />
              <button
                type="button"
                onClick={(e) => remove(r.key, e.timeStamp)}
                aria-label={`Remove ${r.label.trim() || `event ${i + 1}`}`}
                className="cd-x"
              >
                <Icon d={CROSS} />
              </button>
              <input
                type="date"
                data-row-date={r.key}
                value={r.date}
                onChange={(e) => change(r.key, { date: e.target.value })}
                aria-label={`Event ${i + 1} date`}
                aria-describedby={undated ? `cd-hint-${r.key}` : undefined}
                className="cd-input cd-date"
              />
              {undated ? (
                <span id={`cd-hint-${r.key}`} className="cd-hint">
                  No date yet. It waits on the sticky until you pick one.
                </span>
              ) : null}
            </li>
          );
        })}
      </ul>
      {full ? (
        <p className="cd-hint">{COUNTDOWN_MAX_EVENTS} dates is the most. Remove one or clear past ones to add another.</p>
      ) : (
        <button type="button" data-add onClick={add} className="cd-add">
          <Icon d={PLUS} /> Add date
        </button>
      )}
      {children}
    </div>
  );
}

export const COUNTDOWN_CSS = `
.cd-face { display: flex; flex-direction: column; gap: 4px; height: 100%; color: var(--ink); }
.cd-title { font-size: 13px; font-weight: 600; line-height: 1.2; }
.cd-big { font-family: ui-serif, Georgia, serif; font-size: 34px; line-height: 1.05; font-variant-numeric: tabular-nums; }
/* Today: a highlighter stroke under the word, in the paper's own ink. */
.cd-big.is-today span {
  background-image: linear-gradient(to top, transparent .08em, color-mix(in srgb, var(--ink) 18%, transparent) .08em, color-mix(in srgb, var(--ink) 18%, transparent) .42em, transparent .42em);
  padding: 0 .06em; margin: 0 -.06em;
}
.cd-start { font-size: 15px; }
.cd-label { font-size: 13px; line-height: 1.3; overflow-wrap: anywhere; }
.cd-row-date { color: color-mix(in srgb, var(--ink) 80%, var(--paper)); white-space: nowrap; }
.cd-none { font-size: 13px; font-style: italic; color: color-mix(in srgb, var(--ink) 80%, var(--paper)); }
.cd-list { margin: 6px 0 0; padding: 6px 0 0; border-top: 1px solid color-mix(in srgb, var(--ink) 20%, transparent); list-style: none; font-size: 12px; line-height: 1.4; }
.cd-list li { display: flex; gap: 8px; justify-content: space-between; align-items: baseline; }
.cd-row-label { overflow-wrap: anywhere; }
.cd-row-when { white-space: nowrap; font-variant-numeric: tabular-nums; }
/* Past and undated rows step back by style, not by fading below AA. */
.cd-list li.cd-past, .cd-list li.cd-undated { font-style: italic; color: color-mix(in srgb, var(--ink) 80%, var(--paper)); }
.cd-list li.cd-past .cd-row-date { color: inherit; }
.cd-clear { align-self: flex-start; margin-top: 2px; font-size: 12px; text-decoration: underline; text-underline-offset: 2px; cursor: pointer; }
.cd-add {
  display: inline-flex; align-items: center; gap: 4px; align-self: flex-start;
  min-height: 28px; padding: 0 10px 0 7px; border-radius: 999px; border: 1.5px solid var(--ink);
  color: var(--ink); background: transparent; font: 600 12px/1 ui-sans-serif, system-ui, sans-serif; cursor: pointer;
}
.cd-add:hover { background: color-mix(in srgb, var(--ink) 8%, transparent); }
.cd-face :focus-visible, .cd-editor :focus-visible { outline: 2px solid var(--ink); outline-offset: 2px; }
.cd-editor { display: flex; flex-direction: column; gap: 6px; min-height: 0; flex: 1; overflow-y: auto; scrollbar-gutter: stable; padding: 2px 2px 0 0; font-size: 12px; color: var(--ink); }
.cd-editor ::selection { background: color-mix(in srgb, var(--ink) 22%, transparent); }
.cd-input { min-width: 0; background: rgba(255,255,255,.5); border: 1px solid color-mix(in srgb, var(--ink) 25%, transparent); border-radius: 4px; padding: 4px 6px; color: inherit; font: inherit; caret-color: var(--ink); }
.cd-input::placeholder { color: color-mix(in srgb, var(--ink) 62%, transparent); }
.cd-input:focus-visible { outline-offset: 0; }
.cd-title-input { font-weight: 600; }
.cd-rows { display: flex; flex-direction: column; gap: 6px; margin: 0; padding: 0; list-style: none; }
.cd-edit-row { display: grid; grid-template-columns: minmax(0, 1fr) 28px; gap: 3px 4px; align-items: center; padding-bottom: 6px; border-bottom: 1px dashed color-mix(in srgb, var(--ink) 22%, transparent); }
.cd-edit-row .cd-date, .cd-edit-row .cd-hint, .cd-edit-row .cd-divider { grid-column: 1 / -1; }
.cd-date { width: 100%; }
.cd-divider { margin-top: 4px; font-size: 11px; font-weight: 600; letter-spacing: .04em; text-transform: uppercase; color: color-mix(in srgb, var(--ink) 85%, var(--paper)); }
.cd-x { display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; border-radius: 999px; color: var(--ink); }
.cd-x:hover { background: color-mix(in srgb, var(--ink) 10%, transparent); }
.cd-hint { font-size: 11px; line-height: 1.35; font-style: italic; color: color-mix(in srgb, var(--ink) 85%, var(--paper)); }
`;
