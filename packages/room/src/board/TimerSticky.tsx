"use client";

/**
 * The face of a Timer sticky: its label, the clock, and the controls.
 *
 * Stopped: pick a length (5/15/25/50, or −/+ one minute), then Start.
 * Running: Pause or Reset. Paused: Resume or Reset. About two minutes before
 * the end, a quiet heads-up: one soft note and "Almost time". Finished: a soft
 * chime, the sticky glows until it's touched, and it offers Break or Keep
 * going, never an order. Keep going counts up past the end until Done.
 *
 * Only start, pause, the heads-up and finish are announced; the ticking clock isn't.
 */

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { PAPER } from "../paper";
import { keepAwake, playChime, playNudge } from "../chime";
import type { BoardSticky } from "./model";
import { boardStore } from "./store";
import {
  TIMER_MAX,
  TIMER_MIN,
  TIMER_PRESETS,
  HEADS_UP_MS,
  backToFocus,
  breakMinutes,
  finishTimer,
  formatClock,
  inHeadsUp,
  keepGoing,
  makeTimer,
  overMs,
  pauseTimer,
  remainingMs,
  resetTimer,
  setTimerMinutes,
  startTimer,
  takeBreak,
  timerPhase,
  type TimerPhase,
  type TimerState,
} from "./timer";

/** A timer that ended longer ago than this (page closed) finishes quietly. */
const CHIME_GRACE_MS = 15_000;
/** A finished timer chimes again this often until it's touched, for this long at most. */
const RING_EVERY_MS = 7_500;
const RING_FOR_MS = 5 * 60_000;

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
const PLAY = "M5 3.5v9l7-4.5z";
const PAUSE = "M5.5 3.5v9M10.5 3.5v9";
const RESET = "M3 8a5 5 0 1 0 1.5-3.6M3 3v2.5h2.5";
const MINUS = "M3.5 8h9";
const PLUS = "M3.5 8h9M8 3.5v9";
const CHECK = "m3 8.5 3.2 3L13 4.5";
const CUP = "M3.5 6.5h7v3a3 3 0 0 1-3 3h-1a3 3 0 0 1-3-3zM10.5 7.5h1a1.5 1.5 0 0 1 0 3h-1M6 2.5v2M8.5 2.5v2";
const ON = "M3 8h9M9 4.5 12.5 8 9 11.5";

const stop = (e: { stopPropagation(): void }) => e.stopPropagation();
/** The wall clock, read in event handlers and timers (never during render). */
const clockNow = () => Date.now();

function TmButton(props: {
  onClick: () => void;
  label: string;
  children: React.ReactNode;
  primary?: boolean;
  quiet?: boolean;
  pressed?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      aria-label={props.label}
      aria-pressed={props.pressed}
      disabled={props.disabled}
      // Buttons don't start a drag or open the editor.
      onPointerDown={stop}
      onDoubleClick={stop}
      onClick={props.onClick}
      className={`tm-btn${props.primary ? " tm-primary" : ""}${props.quiet ? " tm-quiet" : ""}`}
    >
      {props.children}
    </button>
  );
}

/** How the clock reads to a screen reader after the time, per phase. */
const CLOCK_SUFFIX: Record<TimerPhase, string> = {
  stopped: "",
  running: "left",
  paused: "left, paused",
  done: ", time's up",
  over: "past the end",
};

/**
 * The buttons for where the timer is: pick a length and Start, Pause or Resume
 * and Reset, Break or Keep going once it's finished, or Done after keeping going.
 */
function TimerControls({ t, phase, set }: { t: TimerState; phase: TimerPhase; set: (next: TimerState, say?: string) => void }) {
  if (phase === "done" && t.breakFor !== undefined) {
    // The break is over: back to the focus block, or not yet.
    return (
      <div className="tm-row" role="group" aria-label="Break's over. Back to it?">
        <TmButton
          onClick={() => set(backToFocus(t, clockNow()), `Back to it: ${t.breakFor} minutes.`)}
          label={`Back to it: start ${t.breakFor} minutes`}
          primary
        >
          <Icon d={PLAY} /> Back to it
        </TmButton>
        <TmButton onClick={() => set(resetTimer(t), "The timer is ready when you are.")} label="Not yet: set the timer back, stopped">
          Not yet
        </TmButton>
      </div>
    );
  }
  if (phase === "done") {
    // Two equal choices: neither is the one you're meant to pick.
    const rest = breakMinutes(t.minutes);
    return (
      <div className="tm-row" role="group" aria-label={`Time's up. Take a ${rest} minute break, or keep going?`}>
        <TmButton onClick={() => set(takeBreak(t, clockNow()), `Break: ${rest} minutes.`)} label={`Take a ${rest} minute break`}>
          <Icon d={CUP} /> Break {rest}m
        </TmButton>
        <TmButton onClick={() => set(keepGoing(t, clockNow()), "Keeping going. The clock counts up.")} label="Keep going past the end">
          <Icon d={ON} /> Keep going
        </TmButton>
      </div>
    );
  }
  if (phase === "over") {
    return (
      <div className="tm-row">
        <TmButton onClick={() => set(resetTimer(t), "Timer reset.")} label="Done: stop and reset the timer" primary>
          <Icon d={CHECK} /> Done
        </TmButton>
      </div>
    );
  }
  if (phase === "running" || phase === "paused") {
    return (
      <div className="tm-row">
        {phase === "running" ? (
          <TmButton onClick={() => set(pauseTimer(t, clockNow()), "Timer paused.")} label="Pause" primary>
            <Icon d={PAUSE} /> Pause
          </TmButton>
        ) : (
          <TmButton onClick={() => set(startTimer(t, clockNow()), "Timer resumed.")} label="Resume" primary>
            <Icon d={PLAY} /> Resume
          </TmButton>
        )}
        <TmButton onClick={() => set(resetTimer(t), "Timer reset.")} label="Reset" quiet>
          <Icon d={RESET} /> Reset
        </TmButton>
      </div>
    );
  }
  // The minus and plus sit beside the clock (TimerFace). Here: the presets, quieter and set
  // apart, then Start alone on its own row, so a slip can't pick a preset or start by mistake.
  return (
    <>
      <div className="tm-row tm-presets" role="group" aria-label="Length">
        {TIMER_PRESETS.map((m) => (
          <TmButton key={m} onClick={() => set(setTimerMinutes(t, m))} label={`${m} minutes`} pressed={t.minutes === m}>
            {m}
          </TmButton>
        ))}
      </div>
      <div className="tm-row tm-go">
        <TmButton
          onClick={() => set(startTimer(t, clockNow()), `Timer started: ${t.minutes} minutes.`)}
          label={`Start ${t.minutes} minute timer`}
          primary
        >
          <Icon d={PLAY} /> Start
        </TmButton>
      </div>
    </>
  );
}

/** Minus and plus, either side of the clock: they change the number they sit beside (stopped only). */
function Stepper({ t, set, children }: { t: TimerState; set: (next: TimerState, say?: string) => void; children: React.ReactNode }) {
  return (
    <div className="tm-dial">
      <TmButton onClick={() => set(setTimerMinutes(t, t.minutes - 1))} label="One minute less" disabled={t.minutes <= TIMER_MIN}>
        <Icon d={MINUS} />
      </TmButton>
      {children}
      <TmButton onClick={() => set(setTimerMinutes(t, t.minutes + 1))} label="One minute more" disabled={t.minutes >= TIMER_MAX}>
        <Icon d={PLUS} />
      </TmButton>
    </div>
  );
}

export function TimerFace({ s }: { s: BoardSticky }) {
  const t: TimerState = s.timer ?? makeTimer();
  const [now, setNow] = useState(clockNow);
  const [said, setSaid] = useState("");
  const phase = timerPhase(t, now);
  const paper = PAPER[s.color] ?? PAPER.sky;
  const label = s.text.trim() || "Timer";

  // Tick while running, and while counting up past the end: once a second,
  // just after the shown second changes (they change on the end's own second
  // boundaries, or the end's when counting up), rather than four times a second.
  const anchor = t.endsAt ?? t.endedAt;
  useEffect(() => {
    if ((phase !== "running" && phase !== "over") || anchor == null) return;
    let id: ReturnType<typeof setTimeout>;
    const tick = () => {
      const at = clockNow();
      setNow(at);
      id = setTimeout(tick, ((((anchor - at) % 1000) + 1000) % 1000) + 15);
    };
    tick();
    return () => clearTimeout(id);
  }, [phase, anchor]);

  const { headsUp, rearm } = useTimerSounds(s.id, t, now, phase);

  const set = (next: TimerState, say?: string) => {
    setNow(clockNow());
    rearm();
    boardStore.getState().setTimer(s.id, next);
    if (say) setSaid(say);
  };
  const style = { "--ink": paper.ink, "--paper": paper.bg } as CSSProperties;
  const live = phase === "done" ? `Time's up: ${label}. Break, or keep going?` : headsUp ? "About 2 minutes left." : said;

  return (
    <div className="tm-face" style={style}>
      <div className="tm-top">
        <div className="tm-label" title={label}>
          {label}
        </div>
        <TimerNote phase={phase} headsUp={headsUp} onBreak={t.breakFor !== undefined} />
      </div>
      {/* The clock and its buttons fill whatever shape the sticky is: stacked when it's tall, side by side when it's wide. */}
      <div className="tm-main">
        <TimerClock t={t} phase={phase} now={now} label={label} set={set} />
        <div className="tm-controls">
          <TimerControls t={t} phase={phase} set={set} />
        </div>
      </div>
      <p className="sr-only" aria-live="polite">
        {live}
      </p>
    </div>
  );
}

/** A word beside the label: almost time, past the end, or on a break. */
function TimerNote({ phase, headsUp, onBreak }: { phase: TimerPhase; headsUp: boolean; onBreak: boolean }) {
  let note = "";
  if (headsUp) note = "Almost time";
  else if (phase === "over") note = "Past the end";
  else if (onBreak && phase !== "done") note = "On a break";
  return note ? <span className="tm-note">{note}</span> : null;
}

/** The clock: what's left (with minus and plus while stopped), what's past the end, or the words when it's done. */
function TimerClock({
  t,
  phase,
  now,
  label,
  set,
}: {
  t: TimerState;
  phase: TimerPhase;
  now: number;
  label: string;
  set: (next: TimerState, say?: string) => void;
}) {
  let clock = formatClock(remainingMs(t, now));
  if (phase === "done") clock = "00:00";
  else if (phase === "over") clock = `+${formatClock(overMs(t, now))}`;
  const aria = `${label}: ${clock} ${CLOCK_SUFFIX[phase]}`;
  if (phase === "stopped") {
    return (
      <Stepper t={t} set={set}>
        <div className="tm-clock" role="timer" aria-label={aria}>
          {clock}
        </div>
      </Stepper>
    );
  }
  const doneWords = t.breakFor !== undefined ? "Break's over" : "Time's up";
  return (
    <div className="tm-dial">
      <div className="tm-clock" role="timer" aria-label={aria}>
        {phase === "done" ? doneWords : clock}
      </div>
    </div>
  );
}

/** How long before a running timer's end the audio is woken for its chime. */
const WAKE_BEFORE_END_MS = 30_000;

/**
 * The timer's sounds: a chime as it runs out, again every so often until it's answered,
 * and one soft note at the last two minutes. `rearm` lets a fresh start chime again.
 */
function useTimerSounds(id: string, t: TimerState, now: number, phase: TimerPhase) {
  // Ran out (now, or while the page was closed): mark it finished, and chime.
  const chimed = useRef(false);
  useEffect(() => {
    if (t.endsAt === null || t.done || now < t.endsAt) return;
    const late = now - t.endsAt;
    // Not a user change: keep a recorded scene's timer temporary.
    boardStore.setState((b) => ({ stickies: b.stickies.map((x) => (x.id === id ? { ...x, timer: finishTimer(t) } : x)) }));
    if (late < CHIME_GRACE_MS && !chimed.current) {
      chimed.current = true;
      void playChime();
    }
  }, [now, t, id]);

  // Finished: chime again every so often (it's easy to miss once) until it's answered
  // (Break, Keep going, Back to it, Not yet), for a few minutes at most. Touching the
  // sticky to look at it or move it doesn't count as an answer.
  const ringing = phase === "done" && t.endedAt !== null && clockNow() - t.endedAt < RING_FOR_MS;
  useEffect(() => {
    if (!ringing) return;
    const iv = setInterval(() => {
      if (t.endedAt !== null && clockNow() - t.endedAt < RING_FOR_MS) void playChime();
    }, RING_EVERY_MS);
    return () => clearInterval(iv);
  }, [ringing, t.endedAt]);

  // The heads-up: one soft note as it crosses into the last two minutes (not
  // when the page reopens well inside them, or on Resume there).
  const headsUp = inHeadsUp(t, now);
  const nudged = useRef(false);
  useEffect(() => {
    if (!headsUp || nudged.current) return;
    nudged.current = true;
    if (remainingMs(t, now) > HEADS_UP_MS - CHIME_GRACE_MS) void playNudge();
  }, [headsUp, now, t]);

  // With the band paused the audio sleeps: from just before the end until it's
  // answered, keep it awake, so the chime doesn't have to wake it on its own.
  const soon = phase === "running" && remainingMs(t, now) <= WAKE_BEFORE_END_MS;
  const awake = soon || ringing;
  useEffect(() => (awake ? keepAwake() : undefined), [awake]);

  const rearm = () => {
    chimed.current = false;
    nudged.current = false;
  };
  return { headsUp, rearm };
}

export const TIMER_CSS = `
/* The face sizes itself to the sticky (a container): the clock and the buttons grow with the paper,
   stacked in a tall sticky and side by side in a wide one. At the usual size it reads as it always has. */
.tm-face { position: relative; display: flex; flex-direction: column; gap: 6px; height: 100%; color: var(--ink); container-type: size; }
.tm-main { flex: 1; min-height: 0; display: flex; flex-direction: column; justify-content: center; gap: max(6px, 4cqmin); }
.tm-controls { display: flex; flex-direction: column; gap: max(4px, 2.5cqmin); }
/* The clock with its stepper either side; the presets quieter and set apart; Start alone and wide. */
.tm-dial { display: flex; align-items: center; gap: max(6px, 3cqmin); }
/* The presets share their row equally, like a segmented control, and their words shrink to fit it:
   at any size, every preset stays on the paper. */
.tm-presets { container-type: inline-size; flex-wrap: nowrap; font-size: clamp(12px, 5.5cqmin, 24px); }
.tm-presets .tm-btn {
  flex: 1 1 0; min-width: 0; padding: 0; font-size: min(1em, 10cqi);
  min-height: max(26px, 2.1em); border-width: 1px; font-weight: 500; opacity: .85;
}
.tm-presets .tm-btn[aria-pressed="true"] { opacity: 1; }
.tm-go { margin-top: max(6px, 3cqmin); }
.tm-go .tm-btn { flex: 1; min-height: max(36px, 2.8em); }
.tm-btn.tm-quiet { border-color: transparent; text-decoration: underline; text-underline-offset: 3px; }
.tm-btn svg { width: max(12px, .9em); height: max(12px, .9em); }
/* A narrow, tall timer: the presets 2 × 2, each at its full size. */
@container (max-width: 200px) and (min-height: 200px) {
  .tm-face .tm-presets { display: grid; grid-template-columns: 1fr 1fr; gap: 4px; }
  .tm-face .tm-presets .tm-btn { font-size: 1em; }
}
/* A short timer: no room for the presets (minus and plus still set any length), and tighter rows. */
@container (max-height: 130px) {
  .tm-face .tm-presets { display: none; }
  .tm-face .tm-main { gap: 4px; }
  .tm-face .tm-go { margin-top: 2px; }
  .tm-face .tm-go .tm-btn { min-height: 30px; }
}
/* A narrow timer: minus and plus go under the clock, side by side, so "− 25:00 +" never overflows. */
@container (max-width: 180px) {
  .tm-face .tm-dial { display: grid; grid-template-columns: 1fr 1fr; gap: 4px; }
  .tm-face .tm-dial .tm-clock { grid-column: 1 / -1; grid-row: 1; font-size: clamp(22px, 24cqw, 34px); }
}

.tm-top { display: flex; align-items: baseline; gap: 6px; min-width: 0; }
.tm-label { flex: 1; min-width: 0; font-size: 13px; font-weight: 600; line-height: 1.2; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.tm-note { flex: none; font-size: 11px; font-style: italic; line-height: 1.2; opacity: .75; }
/* 34px at the usual size, then growing with the width (and never taller than the paper allows). */
.tm-clock { font-family: ui-serif, Georgia, serif; font-size: clamp(34px, min(calc(30cqw - 23px), 26cqh), 160px); line-height: 1.05; font-variant-numeric: tabular-nums; letter-spacing: .01em; }
.tm-row { display: flex; flex-wrap: wrap; gap: max(4px, 1.5cqmin); }
.tm-btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 4px;
  min-width: max(32px, 2.6em); min-height: max(30px, 2.5em); padding: 0 .75em; border-radius: 999px;
  border: 1.5px solid var(--ink); background: transparent; color: var(--ink);
  font: 600 clamp(12px, 5.5cqmin, 24px)/1 ui-sans-serif, system-ui, sans-serif; font-variant-numeric: tabular-nums; cursor: pointer;
}
.tm-btn:hover:enabled { background: rgba(0,0,0,.06); }
.tm-btn[aria-pressed="true"] { background: var(--ink); color: var(--paper); }
.tm-btn.tm-primary { background: var(--ink); color: var(--paper); padding: 0 1em; }
.tm-btn.tm-primary:hover:enabled { filter: brightness(1.15); }
.tm-btn:disabled { opacity: .45; cursor: default; }
.tm-btn:focus-visible { outline: 2px solid var(--ink); outline-offset: 2px; }
/* A wide sticky: the clock on the left, its buttons beside it, the clock sized by the height. */
@container (min-aspect-ratio: 8 / 5) and (min-width: 300px) {
  .tm-face .tm-main { flex-direction: row; align-items: center; justify-content: flex-start; gap: max(10px, 5cqw); }
  .tm-face .tm-clock { font-size: clamp(34px, min(12cqw, 50cqh), 160px); }
  .tm-face .tm-dial { flex: none; }
  .tm-face .tm-controls { flex: 1; min-width: 0; }
}
/* A finished timer's paper glows until it's touched (set on the paper by the Board). */
.sticky-paper.timer-done {
  box-shadow: 0 0 0 3px rgba(240,160,40,.95), 0 6px 26px 8px rgba(240,160,40,.55);
  animation: tm-pulse 1.6s ease-in-out infinite;
}
@keyframes tm-pulse { 50% { box-shadow: 0 0 0 3px rgba(240,160,40,.65), 0 6px 16px 4px rgba(240,160,40,.3); } }
@media (prefers-reduced-motion: reduce) { .sticky-paper.timer-done { animation: none; } }
`;
