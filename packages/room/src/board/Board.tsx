"use client";

/**
 * The Board: free-placement stickies over the Room.
 *
 * - Drag anywhere; the touched sticky comes to the front.
 * - Hover for handles: × delete (5 s Undo), ↻ rotate, and a resize grip.
 * - ⌥ + scroll also rotates. Rotation snaps at 0/90/180/270° (±4°) with an
 *   angle readout and a guide line.
 * - Double-click to edit the markdown in place; task-list checkboxes tick.
 * - Saved to localStorage (debounced), synced across tabs.
 *
 * Nothing animates here: arrival animation is reserved for model writing.
 */

import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type CSSProperties,
  type RefObject,
  type WheelEvent as ReactWheelEvent,
} from "react";
import { createPortal } from "react-dom";
import { FormattingBar, LinkPopover, useNoteEditing } from "./NoteEditing";
import { blurStaysInSticky } from "./textareaEdit";
import { BoardMarkdown } from "./BoardMarkdown";
import { useStore } from "zustand";
import { STICKY_CSS } from "../Sticky";
import { PAPER, PAPER_COLORS, paperStyle } from "../paper";
import {
  LEVEL_SAY,
  RESET_ROUGH,
  roughDayLead,
  soonOf,
  MAX_CHARS,
  MAX_SIZE,
  MAX_STICKIES,
  MAX_STORED,
  MIN_SIZE,
  DEFAULT_W,
  DEFAULT_H,
  clamp,
  nextTilt,
  normalizeAngle,
  snapAngle,
  stickyLabel,
  tickedCount,
  type BoardSticky,
  type PlanLevel,
} from "./model";
import { usePlanAgainHandler } from "./planAgain";
import { RequestSlip, SLIP_CSS } from "./RequestSlip";
import { countdownSummary, makeCountdown } from "./countdown";
import { COUNTDOWN_CSS, CountdownEditor, CountdownFace, useLocalDate } from "./CountdownSticky";
import { TIMER_CSS, TimerFace } from "./TimerSticky";
import { JAM_CSS, JAM_PLAYS, JamElsewhere, JamFace } from "./JamSticky";
import { boardStore, useBoard, type BoardState } from "./store";
import { setRoughDay, useRoughDay } from "./roughDay";
import { startBoardSync } from "./sync";
import { pinchFrame, type PinchStart, type Pt } from "./pinch";
import { edgeAt, edgeResize, type Edge, type EdgeStart } from "./edges";
import { snapMove, snapResize, type Box, type Guide } from "./guides";
import { bringBack, putAway, putAwayStore } from "./putAway";
import { PHONE } from "../media";
import { TOAST, TOAST_ACTION, TOAST_BOTTOM, UNDO_MS } from "../toast";

const NOTICE_MS = 3000;

// --- One sticky ------------------------------------------------------------

/**
 * On a phone the Board is drawn at `shorter screen edge / SCALE_EDGE`, kept
 * between SCALE_MIN and 1: about 0.5 on a phone held either way, so it sees
 * the room much as a desktop does. A phone is under the md width, or a
 * short touch screen (a phone on its side).
 */
const SCALE_EDGE = 820;
const SCALE_MIN = 0.4;

/**
 * How big the Board draws its stickies. Sizes stay stored in desktop px, so one
 * Board looks right on both; only the paper is drawn smaller (handles keep
 * their touch size). `?boardScale=0.6` overrides it in development, for tuning on a phone.
 */
function useBoardScale(ref: RefObject<HTMLDivElement | null>): { scale: number; max: number } {
  const [size, setSize] = useState({ scale: 1, max: MAX_SIZE });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const override = process.env.NODE_ENV === "production" ? 0 : Number(new URLSearchParams(window.location.search).get("boardScale"));
    const measure = () => {
      const w = el.clientWidth,
        h = el.clientHeight;
      const phone = window.matchMedia(PHONE).matches;
      const scale = override > 0 ? override : phone ? Math.min(1, Math.max(SCALE_MIN, Math.min(w, h) / SCALE_EDGE)) : 1;
      // Drawn smaller, a sticky may grow until it nearly fills the screen's width (stopping where there's visibly no room).
      const max = scale < 1 ? Math.round(clamp((w - 32) / scale, MAX_SIZE, MAX_STORED)) : MAX_SIZE;
      setSize((s) => (s.scale === scale && s.max === max ? s : { scale, max }));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return size;
}

/** How far a finger may wander and still count as a tap, in px. */
const TAP_SLOP = 8;

type Gesture =
  | { kind: "drag"; id: string; dx: number; dy: number }
  | ({ kind: "resize"; id: string; px: number; py: number } & EdgeStart)
  | { kind: "rotate"; id: string; cx: number; cy: number; a0: number; r0: number };

/** What the handles call a sticky. */
const nounOf = (s: BoardSticky) => (s.kind === "timer" || s.kind === "countdown" ? s.kind : s.kind === "jam" ? "Jam sticky" : "sticky");

/** What a screen reader hears for a sticky: its kind and the start of its text. */
function stickyAria(s: BoardSticky, day: string): string {
  if (s.kind === "timer") return `Timer: ${s.text.trim() || "untitled"}, ${s.timer?.minutes ?? 25} minutes`;
  if (s.kind === "countdown") return countdownSummary(s.countdown ?? makeCountdown(), s.text, day);
  if (s.kind === "jam") return "Jam sticky: play along with the band";
  const first = s.text.split("\n").find((l) => l.trim()) ?? "";
  return `${stickyLabel(s)}: ${
    first
      .replace(/[#*_`>\[\]-]/g, "")
      .trim()
      .slice(0, 60) || "empty"
  }`;
}

/** The angle while rotating, with a guide line when it snaps to a right angle. */
function RotateReadout({ snapped, rotation }: { snapped: boolean; rotation: number }) {
  return (
    <>
      {snapped ? <div className="pointer-events-none absolute left-1/2 top-1/2 h-px w-[220%] -translate-x-1/2 bg-amber-300/90" /> : null}
      <div
        className={`pointer-events-none absolute -top-9 left-1/2 z-20 -translate-x-1/2 rounded-full px-2 py-0.5 font-mono text-[11px] ${snapped ? "bg-amber-300 text-stone-900" : "bg-black/75 text-white"}`}
        style={{ transform: `translateX(-50%) rotate(${-rotation}deg)` }}
      >
        {Math.round(rotation)}°
      </div>
    </>
  );
}

/** Stop a press inside a sticky's controls from dragging or editing the sticky. */
const keepInside = {
  onPointerDown: (e: ReactPointerEvent) => e.stopPropagation(),
  onDoubleClick: (e: { stopPropagation: () => void }) => e.stopPropagation(),
};

/**
 * A System sticky's footer: the why line (tuck it away, or double-click to
 * reword it) and, on Today, tomorrow's first step and the Rough day? switch.
 */
function PlanFooter({ s, rough }: { s: BoardSticky; rough: boolean }) {
  const plan = s.plan!;
  const [editing, setEditing] = useState(false);
  const st = boardStore.getState();
  return (
    <div className="plan-foot" {...keepInside}>
      {plan.part === "today" && plan.tomorrow ? <p className="plan-tomorrow">Tomorrow, first: {plan.tomorrow}</p> : null}
      {plan.part === "today" ? (
        <button type="button" className="board-fresh plan-rough" aria-pressed={rough} onClick={() => setRoughDay(!rough)}>
          {rough ? "Rough day: on until midnight" : "Rough day?"}
        </button>
      ) : null}
      {plan.part === "reset" ? <PutAwayLine /> : null}
      {plan.part === "reset" && plan.level ? <PlanLevelLine level={plan.level} /> : null}
      {plan.why ? (
        plan.tucked ? (
          <button
            type="button"
            className="plan-why-tab"
            onClick={() => st.setPlan(s.id, { tucked: false })}
            aria-label={`Show why: ${plan.why}`}
          >
            why?
          </button>
        ) : editing ? (
          <input
            autoFocus
            defaultValue={plan.why}
            maxLength={200}
            aria-label="Why this sticky helps"
            className="plan-why-edit"
            onBlur={(e) => {
              if (e.currentTarget.value.trim()) st.setPlan(s.id, { why: e.currentTarget.value.trim() });
              setEditing(false);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
            }}
          />
        ) : (
          <p className="plan-why" onDoubleClick={() => setEditing(true)} title="Double-click to reword">
            {/* First, so it sits beside the words however short the last line wraps, and where "why?" comes back. */}
            <button type="button" onClick={() => st.setPlan(s.id, { tucked: true })} aria-label="Tuck the why line away">
              ×
            </button>
            {/* Double-click with a mouse; Enter or Space from the keyboard (a keyboard click has no detail). */}
            <button
              type="button"
              className="plan-why-text"
              aria-label={`Why this helps: ${plan.why}. Reword`}
              onClick={(e) => {
                if (e.detail === 0) setEditing(true);
              }}
            >
              {plan.why}
            </button>
          </p>
        )
      ) : null}
    </div>
  );
}

/**
 * The Weekly reset's put-away line: the notes a plan took off the wall, and
 * one tap to bring them all back (with an Undo). Gone when the pile is empty.
 */
function PutAwayLine() {
  const notes = useStore(putAwayStore, (p) => p.notes);
  if (!notes.length) return null;
  const n = notes.length;
  const back = () => {
    const ids = notes.map((s) => s.id);
    const came = bringBack();
    if (!came) return boardStore.getState().notify(`The board is full (${MAX_STICKIES} stickies). Delete one to bring notes back.`);
    boardStore.getState().notify(came === 1 ? "1 note is back on the wall." : `${came} notes are back on the wall.`, () => {
      const st = boardStore.getState();
      const returned = st.stickies.filter((s) => ids.includes(s.id));
      putAway(returned);
      boardStore.setState({ stickies: st.stickies.filter((s) => !ids.includes(s.id)) });
    });
  };
  return (
    <p className="plan-level">
      Put away: {n === 1 ? "1 note" : `${n} notes`}
      {" · "}
      <button type="button" onClick={back}>
        {n === 1 ? "Bring it back" : "Bring them back"}
      </button>
    </p>
  );
}

/**
 * The Weekly reset's foot line: the level the plan was built at, in the
 * student's own words, and Plan again (asked on the sticky first; no dialog).
 */
function PlanLevelLine({ level }: { level: PlanLevel }) {
  const [asking, setAsking] = useState(false);
  const planAgain = usePlanAgainHandler();
  if (asking && planAgain) {
    return (
      <p className="plan-level" role="group" aria-label="Plan again?">
        Plan again? Your stickies come along.{" "}
        <button
          type="button"
          onClick={() => {
            setAsking(false);
            planAgain();
          }}
        >
          Yes
        </button>
        {" · "}
        <button type="button" autoFocus onClick={() => setAsking(false)}>
          Not now
        </button>
      </p>
    );
  }
  return (
    <p className="plan-level">
      {/* Quoted as on the Planning pad, where the student chose it. */}
      Your plan: &ldquo;{LEVEL_SAY[level]}&rdquo;
      {planAgain ? (
        <>
          {" · "}
          <button type="button" onClick={() => setAsking(true)}>
            Plan again
          </button>
        </>
      ) : null}
    </p>
  );
}

/** A sticky as it reads: a timer's face, its markdown, or a hint to write. */
function StickyBody({ s }: { s: BoardSticky }) {
  if (s.kind === "timer") return <TimerFace s={s} />;
  if (s.kind === "countdown") return <CountdownFace s={s} />;
  if (s.kind === "jam") return JAM_PLAYS ? <JamFace /> : <JamElsewhere />;
  if (!s.text.trim() && !s.plan) return <p className="text-[12px] italic opacity-80">Double-click to write</p>;
  return <NoteBody s={s} />;
}

/**
 * On a rough day, a sticky with a Rough day line leads with it. Today and a
 * Routine fold their list away behind it (a list in sight is still a list of
 * demands); the Focus block's note keeps its task in sight, quieter.
 * Once a week has no line of its own: on a rough day it just waits.
 */
function roughDayLine(s: BoardSticky, rough: boolean): { lowDay: string | null; folds: boolean } {
  if (!rough) return { lowDay: null, folds: false };
  const part = s.plan?.part;
  const lowDay = s.plan?.lowDay || (part === "reset" ? RESET_ROUGH : null);
  return { lowDay, folds: !!lowDay && (part === "today" || part === "routine" || part === "reset") };
}

/** The Rough day line at the top of a sticky: a word of comfort, or the one task to do, tickable. */
function RoughDayLead({ s, lead, onToggle }: { s: BoardSticky; lead: ReturnType<typeof roughDayLead>; onToggle: (line: number) => void }) {
  if (!("task" in lead)) return <p className="plan-lowday">Rough day: {lead.say}</p>;
  // Something the student named that's due soon stays in sight, folded list or not.
  const soon = s.plan?.part === "today" ? soonOf(s.text) : null;
  return (
    <div className="plan-lowday">
      <p>Rough day: just this one</p>
      <BoardMarkdown text={lead.task.text} onToggle={() => onToggle(lead.task.line)} />
      {soon ? <p className="plan-soon">Coming up: {soon}</p> : null}
    </div>
  );
}

/** A written sticky: its markdown (behind its Rough day line on a rough day), Start fresh, and its plan footer. */
function NoteBody({ s }: { s: BoardSticky }) {
  const day = useLocalDate();
  const rough = useRoughDay(day);
  // Unfolded for one day only: the next rough day folds again.
  const [unfoldedOn, setUnfoldedOn] = useState("");
  const { lowDay, folds } = roughDayLine(s, rough);
  const folded = folds && unfoldedOn !== day;
  // A generic line ("Only the first Must") shows that first task itself, tickable.
  const lead = lowDay ? roughDayLead(s.text, lowDay) : null;
  const toggle = (line: number) => boardStore.getState().toggleTask(s.id, line);
  return (
    <>
      {lead ? <RoughDayLead s={s} lead={lead} onToggle={toggle} /> : null}
      {folded ? (
        <button type="button" className="board-fresh" {...keepInside} onClick={() => setUnfoldedOn(day)}>
          {s.plan?.part === "routine" ? "Show the full routine" : "Show the full list"}
        </button>
      ) : (
        <div className={lowDay && !folds ? "opacity-75" : undefined}>
          <BoardMarkdown text={s.text} onToggle={toggle} />
        </div>
      )}
      <StartFresh s={s} day={day} />
      {s.plan ? <PlanFooter s={s} rough={rough} /> : null}
    </>
  );
}

/** Start fresh: how a Routine or Reset checklist repeats. Only once something is ticked, or today's tomorrow line is due. */
function StartFresh({ s, day }: { s: BoardSticky; day: string }) {
  const ticked = tickedCount(s.text);
  // Today's tomorrow line moves up with Start fresh, once the day it was written has passed.
  const plan = s.plan;
  const freshTomorrow = plan?.part === "today" && !!plan.tomorrow && !!plan.day && !!day && plan.day < day;
  if (!ticked && !freshTomorrow) return null;
  return (
    <button
      type="button"
      className="board-fresh"
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onClick={() => boardStore.getState().startFresh(s.id)}
      aria-label={`Start fresh: untick ${ticked === 1 ? "the ticked item" : `all ${ticked} ticked items`}`}
    >
      <HandleIcon d={HANDLE_ICONS.rotate} /> Start fresh
    </button>
  );
}

/** While editing: the paper colours, and how much room the text has left. */
function PaperPicker({ s }: { s: BoardSticky }) {
  const st = boardStore.getState();
  return (
    <div className="mt-1 flex items-center gap-0.5" role="group" aria-label="Paper colour">
      {PAPER_COLORS.map((c) => (
        <button
          key={c}
          type="button"
          aria-label={`${c} paper`}
          aria-pressed={s.color === c}
          // pointerdown + preventDefault keeps the text field focused; click is for the keyboard.
          onPointerDown={(e) => {
            e.preventDefault();
            e.stopPropagation();
            st.update(s.id, { color: c });
          }}
          onClick={() => st.update(s.id, { color: c })}
          className="paper-swatch flex h-6 w-6 items-center justify-center rounded-full"
        >
          <span
            className={`block h-4 w-4 rounded-full ring-1 ${s.color === c ? "ring-2 ring-black/50" : "ring-black/15"}`}
            style={{ background: PAPER[c].bg }}
          />
        </button>
      ))}
      {s.kind === "countdown" || s.kind === "jam" ? null : (
        <span className={`ml-auto font-mono text-[10px] ${s.text.length >= MAX_CHARS ? "font-bold" : "opacity-50"}`}>
          {s.text.length}/{MAX_CHARS}
        </span>
      )}
    </div>
  );
}

/** The hover handles: × delete (not on the vibe sticky), ✎ edit, ↻ rotate, and the resize grip. */
/** The handles' icons: one stroke, one weight. */
const HANDLE_ICONS = {
  remove: "M4.5 4.5l7 7M11.5 4.5l-7 7",
  edit: "M10.5 3.5l2 2-7 7H3.5v-2zM9 5l2 2",
  done: "m3.5 8.5 3 3 6-7",
  rotate: "M12.5 8a4.5 4.5 0 1 1-1.4-3.3M12.5 2.5v3h-3",
  move: "M8 2v12M2 8h12M8 2 6.2 3.8M8 2l1.8 1.8M8 14l-1.8-1.8M8 14l1.8-1.8M2 8l1.8-1.8M2 8l1.8 1.8M14 8l-1.8-1.8M14 8l-1.8 1.8",
} as const;

/**
 * Eat the click that follows a placing tap, so it doesn't land on the room.
 * Deliberately outlives the Move effect (which stops before the click arrives)
 * and cleans up after itself: gone after one click, or after 500ms if none comes.
 */
function swallowNextClick() {
  const swallow = (c: Event) => {
    c.preventDefault();
    c.stopPropagation();
  };
  window.addEventListener("click", swallow, { capture: true, once: true });
  setTimeout(() => window.removeEventListener("click", swallow, true), 500);
}

/**
 * Touch, without dragging: Move (tap it, then tap where the sticky goes) and
 * Tilt (each tap steps through TILTS). Shown on the Selected sticky only; a
 * mouse and the keyboard have their own ways (drag, the handles, arrow keys).
 */
function TapHandles({ s, nudge }: { s: BoardSticky; nudge: (patch: Partial<BoardSticky>) => void }) {
  const [moving, setMoving] = useState(false);
  const noun = nounOf(s);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!moving) return;
    const sticky = button.current?.closest<HTMLElement>(".board-sticky");
    const board = sticky?.parentElement;
    if (!sticky || !board) return;
    // The next tap on the room places the sticky there. A tap on a control, another sticky or this one just stops moving.
    const place = (e: PointerEvent) => {
      const t = e.target instanceof Element ? e.target : null;
      if (t && button.current?.contains(t)) return; // the Move button's own click turns it off
      // The room's own spots (a lamp, the teacup) are part of the picture: the sticky goes there, the lamp stays as it is.
      const control = t?.closest("button, a, input, textarea, select, dialog, [role=button], .board-sticky, [data-keep-clear]");
      if (!t || (control && !control.closest(".room-touch"))) {
        setMoving(false);
        return;
      }
      e.preventDefault();
      e.stopPropagation(); // ours, not the room's: no lamp flips, and the sticky stays Selected
      swallowNextClick();
      const rect = board.getBoundingClientRect();
      const box = sticky.getBoundingClientRect();
      nudge({
        x: ((e.clientX - rect.left - box.width / 2) / rect.width) * 100,
        y: ((e.clientY - rect.top - box.height / 2) / rect.height) * 100,
      });
      setMoving(false);
    };
    const key = (e: KeyboardEvent) => e.key === "Escape" && setMoving(false);
    window.addEventListener("pointerdown", place, true);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("pointerdown", place, true);
      window.removeEventListener("keydown", key);
    };
  }, [moving, nudge]);

  const stop = (e: { stopPropagation(): void }) => e.stopPropagation();
  return (
    <>
      <button
        ref={button}
        type="button"
        aria-label={moving ? `Stop moving the ${noun}` : `Move ${noun}: tap here, then tap where it goes`}
        aria-pressed={moving}
        onPointerDown={stop}
        onClick={() => setMoving((m) => !m)}
        className={`${HANDLE} sticky-handle-tap sticky-handle-move`}
        style={moving ? { background: "#fcd34d", color: "#1c1917" } : undefined}
      >
        <HandleIcon d={HANDLE_ICONS.move} />
      </button>
      {moving ? (
        <span role="status" className="sticky-move-hint">
          Tap where it goes
        </span>
      ) : null}
      <button
        type="button"
        aria-label={`Tilt ${noun}, now ${Math.round(normalizeAngle(s.rotation))} degrees`}
        onPointerDown={stop}
        onClick={() => nudge({ rotation: nextTilt(s.rotation) })}
        className={`${HANDLE} sticky-handle-tap sticky-handle-tilt`}
      >
        <HandleIcon d={HANDLE_ICONS.rotate} />
      </button>
    </>
  );
}
const HandleIcon = ({ d }: { d: string }) => (
  <svg
    aria-hidden
    width="12"
    height="12"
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
/** Shown on hover or focus; always shown where there's no hover (touch). */
const HANDLE =
  "sticky-handle absolute z-10 flex h-6 w-6 items-center justify-center rounded-full bg-white text-stone-700 opacity-0 shadow ring-1 ring-black/10 transition-opacity focus:opacity-100 group-hover:opacity-100";

/** What ✎ says on each kind of sticky; anything not listed is written on. */
const EDIT_HANDLE_TEXT: Partial<Record<BoardSticky["kind"], { label: string; title: string }>> = {
  timer: { label: "Edit timer label", title: "Edit the label (or double-click)" },
  countdown: { label: "Edit countdown dates", title: "Edit the dates (or double-click)" },
  jam: { label: "Change the Jam sticky's paper", title: "Paper colour" },
};
const EDIT_HANDLE_WRITTEN = { label: "Edit sticky", title: "Edit (or double-click)" };

/** ✎ starts editing; while editing it's ✓, which finishes and hands focus back to the sticky. */
function EditHandle({ s, editing }: { s: BoardSticky; editing: boolean }) {
  const stop = (e: { stopPropagation(): void }) => e.stopPropagation();
  if (editing) {
    return (
      <button
        aria-label="Done editing"
        title="Done (or Escape)"
        onPointerDown={stop}
        onClick={(e) => {
          const el = e.currentTarget.closest<HTMLElement>(".board-sticky");
          boardStore.getState().setEditing(null);
          el?.focus();
        }}
        className={`${HANDLE} sticky-handle-edit -top-3 right-5 opacity-100`}
      >
        <HandleIcon d={HANDLE_ICONS.done} />
      </button>
    );
  }
  const text = EDIT_HANDLE_TEXT[s.kind] ?? EDIT_HANDLE_WRITTEN;
  return (
    <button
      aria-label={text.label}
      title={text.title}
      onPointerDown={stop}
      onClick={() => boardStore.getState().setEditing(s.id)}
      className={`${HANDLE} sticky-handle-edit -top-3 right-5`}
    >
      <HandleIcon d={HANDLE_ICONS.edit} />
    </button>
  );
}

/** The hover handles: × delete (not on the vibe sticky), ✎ edit (✓ done while editing), ↻ rotate, and the resize grip. */
function StickyHandles({
  s,
  editing,
  nudge,
  onRotate,
  onGesture,
}: {
  s: BoardSticky;
  editing: boolean;
  nudge: (patch: Partial<BoardSticky>) => void;
  onRotate: (e: ReactPointerEvent) => void;
  onGesture: (g: Gesture, e: ReactPointerEvent) => void;
}) {
  const st = boardStore.getState();
  const noun = nounOf(s);
  const stop = (e: { stopPropagation(): void }) => e.stopPropagation();
  return (
    <>
      {s.kind !== "vibe" ? (
        <button
          aria-label={`Delete ${noun}`}
          title="Delete"
          onPointerDown={stop}
          onClick={() => st.remove(s.id)}
          className={`${HANDLE} -left-3 -top-3 hover:bg-rose-100 hover:text-rose-700`}
        >
          <HandleIcon d={HANDLE_ICONS.remove} />
        </button>
      ) : null}
      <EditHandle s={s} editing={editing} />
      <button
        aria-label={`Rotate ${noun}, ${Math.round(s.rotation)} degrees`}
        title="Drag to rotate (or ⌥ + scroll; arrow keys when focused)"
        onPointerDown={(e) => {
          e.stopPropagation();
          onRotate(e);
        }}
        onKeyDown={(e) => {
          if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
          e.preventDefault();
          e.stopPropagation();
          nudge({ rotation: snapAngle(s.rotation + (e.key === "ArrowRight" ? 5 : -5)).angle });
        }}
        className={`${HANDLE} sticky-handle-fine -right-3 -top-3 cursor-grab`}
      >
        <HandleIcon d={HANDLE_ICONS.rotate} />
      </button>
      <button
        aria-label={`Resize ${noun}, ${Math.round(s.w)} by ${Math.round(s.h)} pixels`}
        title="Drag to resize (arrow keys when focused)"
        onKeyDown={(e) => {
          if (!e.key.startsWith("Arrow")) return;
          e.preventDefault();
          e.stopPropagation();
          nudge({
            w: s.w + (e.key === "ArrowRight" ? 20 : e.key === "ArrowLeft" ? -20 : 0),
            h: s.h + (e.key === "ArrowDown" ? 20 : e.key === "ArrowUp" ? -20 : 0),
          });
        }}
        onPointerDown={(e) => {
          e.stopPropagation();
          onGesture(
            { kind: "resize", id: s.id, px: e.clientX, py: e.clientY, w0: s.w, h0: s.h, angle: s.rotation, ex: 1, ey: 1, x0: s.x, y0: s.y },
            e,
          );
        }}
        className="sticky-handle sticky-handle-fine absolute bottom-1 right-1 z-10 h-5 w-5 cursor-nwse-resize opacity-0 transition-opacity focus:opacity-100 group-hover:opacity-100"
        style={{
          background:
            "linear-gradient(135deg, transparent 50%, rgba(0,0,0,.28) 50%, rgba(0,0,0,.28) 58%, transparent 58%, transparent 70%, rgba(0,0,0,.28) 70%, rgba(0,0,0,.28) 78%, transparent 78%)",
        }}
      />
    </>
  );
}

/** A Jam sticky has nothing to write: ✎ shows only its paper colours. Escape or a click outside finishes. */
function JamPaperEditor({ s, onDone }: { s: BoardSticky; onDone: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => box.current?.querySelector<HTMLElement>("button")?.focus(), []);
  return (
    <div
      ref={box}
      onBlur={(e) => (blurStaysInSticky(e) ? undefined : onDone())}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        const el = e.currentTarget.closest<HTMLElement>(".board-sticky");
        onDone();
        el?.focus();
      }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <p className="text-[12px] italic opacity-80">The Jam sticky&apos;s paper</p>
      <PaperPicker s={s} />
    </div>
  );
}

/** Edit mode: a countdown's dates, or the markdown (a timer's label), plus the paper colours. */
/** The widest a sticky grows to fit its table. */
const TABLE_MAX_W = 640;

function StickyEditor({ s, onDone, maxW }: { s: BoardSticky; onDone: () => void; maxW: number }) {
  const st = boardStore.getState();
  const timer = s.kind === "timer";
  const paper = PAPER[s.color] ?? PAPER.butter;
  const area = useRef<HTMLTextAreaElement>(null);
  // Opening the editor (a double-click, ✎ or Enter) puts you in the text.
  useEffect(() => area.current?.focus(), []);
  const [linkSel, setLinkSel] = useState<{ a: number; b: number } | null>(null);
  const openLink = () => {
    const t = area.current;
    if (t) setLinkSel({ a: t.selectionStart, b: t.selectionEnd });
  };
  useNoteEditing(area, {
    enabled: !timer && s.kind !== "countdown",
    max: MAX_CHARS,
    fit: { w: s.w, maxW, grow: (w) => st.update(s.id, { w }) },
    commit: (text) => st.update(s.id, { text }),
    onLink: openLink,
  });
  if (s.kind === "jam") return <JamPaperEditor s={s} onDone={onDone} />;
  if (s.kind === "countdown") {
    return (
      <CountdownEditor s={s} onDone={onDone}>
        <PaperPicker s={s} />
      </CountdownEditor>
    );
  }
  return (
    <>
      {timer ? null : <FormattingBar area={area} max={MAX_CHARS} onLink={openLink} />}
      {linkSel ? <LinkPopover area={area} sel={linkSel} max={MAX_CHARS} onClose={() => setLinkSel(null)} onDone={onDone} /> : null}
      <textarea
        ref={area}
        value={s.text}
        maxLength={MAX_CHARS}
        onChange={(e) => st.update(s.id, { text: e.target.value })}
        onBlur={(e) => (blurStaysInSticky(e) ? undefined : onDone())}
        aria-label={timer ? "Timer label" : "Sticky text (markdown)"}
        // The caret starts at the end (a checklist's first item is ready to type).
        onFocus={(e) => {
          const end = e.currentTarget.value.length;
          e.currentTarget.setSelectionRange(end, end);
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape" || (timer && e.key === "Enter")) {
            e.preventDefault();
            // Back to the sticky itself, so the keyboard keeps its place (the blur finishes editing).
            const el = e.currentTarget.closest<HTMLElement>(".board-sticky");
            if (el) el.focus();
            else e.currentTarget.blur();
          }
        }}
        onPointerDown={(e) => e.stopPropagation()}
        placeholder={timer ? "A label, e.g. Focus block" : "Write in markdown…\n## A heading\n- [ ] a checkbox"}
        className="min-h-0 w-full flex-1 resize-none bg-transparent font-mono text-[12px] leading-snug outline-none placeholder:italic placeholder:opacity-80"
        style={{ color: paper.ink }}
      />
      <PaperPicker s={s} />
    </>
  );
}

function StickyViewImpl({
  s,
  editing,
  selected,
  scale,
  maxSize,
  lifted,
  fit,
  readout,
  onGesture,
  onWheel,
}: {
  s: BoardSticky;
  editing: boolean;
  /** Touch only: the one sticky showing its handles (see `.is-selected`). */
  selected: boolean;
  /** How big the Board draws stickies (1 on desktop). A sticky being edited is drawn full size, so its text is readable. */
  scale: number;
  /** The most a side may be stored at here (MAX_SIZE on a desktop; about the screen's width on a phone). */
  maxSize: number;
  lifted: boolean;
  /** Grow to fit the text before the next paint (a delivery just landed). */
  fit: boolean;
  readout: { snapped: boolean } | null;
  onGesture: (g: Gesture, e: ReactPointerEvent) => void;
  onWheel: (s: BoardSticky, e: ReactWheelEvent) => void;
}) {
  const st = boardStore.getState();
  const ref = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  useFitToText(s, { fit, editing, scale }, ref, contentRef);

  const nudge = (patch: Partial<BoardSticky>) =>
    st.update(s.id, {
      ...patch,
      ...(patch.w !== undefined ? { w: clamp(patch.w, MIN_SIZE, maxSize) } : {}),
      ...(patch.h !== undefined ? { h: clamp(patch.h, MIN_SIZE, maxSize) } : {}),
    });
  const k = editing ? 1 : scale;
  // Drawn no bigger than this screen allows (a sticky grown wide on a phone, opened on a desktop); the stored size is kept.
  const w = Math.min(s.w, maxSize),
    h = Math.min(s.h, maxSize);
  // On a phone, a sticky grown past its usual size zooms its content with it (bigger words and
  // controls, still readable at the Board's small scale), by the smaller of the two growths so
  // nothing spills; one only made taller just shows more lines.
  // At most a little bigger than on a desktop.
  const zoom = scale < 1 && !editing ? Math.max(1, Math.min(w / DEFAULT_W, h / DEFAULT_H, 1.25 / scale)) : 1;
  const z = k * zoom;
  // Editing on a phone: the sticky becomes a straight, full-width card near the top, clear of the keyboard.
  const phoneEdit = editing && scale < 1;
  // …and the pinned notes under the top bar step aside, as they do for Fine-tune.
  useRootFlag("data-sticky-editing", phoneEdit);
  const room = useEditRoom(phoneEdit, ref);
  const day = useLocalDate();
  const label = stickyAria(s, day);

  // A sticky left blank stays on the Board (it shows "Double-click to write").
  const stopEditing = () => st.setEditing(null);

  /** The edge under the pointer, in the sticky's own frame (touch: only once it's Selected, so small stickies still drag). */
  const edgeUnder = (e: ReactPointerEvent): Edge | null => {
    const el = ref.current;
    if (!el || editing || (e.pointerType === "touch" && !selected)) return null;
    const r = el.getBoundingClientRect();
    const a = (-s.rotation * Math.PI) / 180;
    const vx = e.clientX - (r.left + r.width / 2),
      vy = e.clientY - (r.top + r.height / 2);
    const x = vx * Math.cos(a) - vy * Math.sin(a) + el.offsetWidth / 2;
    const y = vx * Math.sin(a) + vy * Math.cos(a) + el.offsetHeight / 2;
    return edgeAt(x, y, el.offsetWidth, el.offsetHeight, e.pointerType === "touch" ? 16 : 8);
  };

  const startRotate = (e: ReactPointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    const cx = r.left + r.width / 2,
      cy = r.top + r.height / 2;
    onGesture({ kind: "rotate", id: s.id, cx, cy, a0: (Math.atan2(e.clientY - cy, e.clientX - cx) * 180) / Math.PI, r0: s.rotation }, e);
  };

  return (
    <div
      ref={ref}
      className={`board-sticky group ${selected || editing ? "is-selected" : ""} pointer-events-auto absolute touch-none select-none outline-none focus-visible:ring-2 focus-visible:ring-amber-300`}
      style={phoneEdit ? phoneEditFrame(s, room) : stickyFrame(s, { w, h, k, editing })}
      role="group"
      aria-label={label}
      data-sticky-id={s.id}
      tabIndex={editing ? -1 : 0}
      onKeyDown={(e) => {
        if (editing || e.target !== e.currentTarget) return;
        if (e.key === "Enter") {
          e.preventDefault();
          if (s.kind !== "jam") st.setEditing(s.id); // a Jam sticky has nothing to write
        } else if ((e.key === "Delete" || e.key === "Backspace") && s.kind !== "vibe") {
          e.preventDefault();
          st.remove(s.id);
        } else if (e.key.startsWith("Arrow")) {
          e.preventDefault();
          const d = e.shiftKey ? 5 : 1;
          nudge({
            x: s.x + (e.key === "ArrowRight" ? d : e.key === "ArrowLeft" ? -d : 0),
            y: s.y + (e.key === "ArrowDown" ? d : e.key === "ArrowUp" ? -d : 0),
          });
        }
      }}
      onPointerDown={(e) => {
        if (editing || e.button !== 0) return;
        // Near a side or a bottom corner, a press resizes instead of moving it.
        const edge = edgeUnder(e);
        if (edge)
          onGesture(
            { kind: "resize", id: s.id, px: e.clientX, py: e.clientY, w0: s.w, h0: s.h, angle: s.rotation, x0: s.x, y0: s.y, ...edge },
            e,
          );
        else onGesture({ kind: "drag", id: s.id, dx: e.clientX, dy: e.clientY }, e);
      }}
      // A mouse over an edge shows which way it resizes.
      onPointerMove={(e) => {
        if (e.pointerType !== "mouse" || e.buttons) return;
        const edge = edgeUnder(e);
        const code = edge ? `${edge.ex === -1 ? "l" : edge.ex === 1 ? "r" : ""}${edge.ey ? "b" : ""}` : "";
        if ((e.currentTarget.dataset.edge ?? "") !== code) {
          if (code) e.currentTarget.dataset.edge = code;
          else delete e.currentTarget.dataset.edge;
        }
      }}
      onPointerLeave={(e) => delete e.currentTarget.dataset.edge}
      onWheel={(e) => onWheel(s, e)}
    >
      {readout ? <RotateReadout snapped={readout.snapped} rotation={s.rotation} /> : null}

      {/* A little reach outside the sides and bottom, so a small sticky's edges are easy to grab. */}
      <span aria-hidden className="sticky-reach" />
      <StickyHandles s={s} editing={editing} nudge={nudge} onRotate={startRotate} onGesture={onGesture} />
      {editing || s.kind === "vibe" ? null : <TapHandles s={s} nudge={nudge} />}

      {/* Drawn smaller on a phone: the paper is laid out at its stored size, then scaled into the sticky's box. */}
      <div
        className={z === 1 ? "contents" : "origin-top-left"}
        style={z === 1 ? undefined : ({ width: w / zoom, height: h / zoom, transform: `scale(${z})`, "--z": z } as CSSProperties)}
      >
        <StickyPaper
          s={s}
          editing={editing}
          lifted={lifted}
          contentRef={contentRef}
          onDone={stopEditing}
          maxW={phoneEdit ? 0 : Math.min(TABLE_MAX_W, maxSize)}
        />
      </div>
    </div>
  );
}

/** Memoized: dragging one sticky re-renders that sticky, not every note's markdown. */
const StickyView = memo(StickyViewImpl);

/** The paper: its kind in the corner, then the words, or the editor while you write. */
function StickyPaper({
  s,
  editing,
  lifted,
  contentRef,
  onDone,
  maxW,
}: {
  s: BoardSticky;
  editing: boolean;
  lifted: boolean;
  contentRef: RefObject<HTMLDivElement | null>;
  onDone: () => void;
  maxW: number;
}) {
  const ringing = s.kind === "timer" && s.timer?.done;
  return (
    <div
      onDoubleClick={() => s.kind !== "jam" && boardStore.getState().setEditing(s.id)}
      className={`sticky-paper ${lifted ? "is-lifted" : ""} ${ringing ? "timer-done" : ""} relative flex h-full cursor-grab flex-col px-4 pb-4 pt-5 active:cursor-grabbing`}
      style={paperStyle(s.color)}
    >
      <span className="sticky-kind">{stickyLabel(s)}</span>
      {editing ? (
        <StickyEditor s={s} onDone={onDone} maxW={maxW} />
      ) : (
        <div
          ref={contentRef}
          className="sticky-scroll min-h-0 flex-1 overflow-y-auto pr-1"
          onWheel={(e) => !e.altKey && e.stopPropagation()}
        >
          <StickyBody s={s} />
        </div>
      )}
    </div>
  );
}

/**
 * Editing on a phone: a straight, full-width card near the top, filling the
 * space you can see above the keyboard (`room`), or 45% of the screen until that's known.
 */
function phoneEditFrame(s: BoardSticky, room: number | null): CSSProperties {
  const tall = room ? `${room}px` : "45dvh";
  return {
    left: 16,
    top: 80,
    width: "calc(100% - 32px)",
    ...(s.kind === "countdown" ? { minHeight: Math.min(s.h, 200), maxHeight: tall } : { height: tall }),
    zIndex: 1,
  };
}

/**
 * How tall the phone edit card can be: from its top to the bottom of what's
 * visible (the visual viewport shrinks when the keyboard opens), less a gap.
 */
function useEditRoom(active: boolean, ref: RefObject<HTMLDivElement | null>): number | null {
  const [room, setRoom] = useState<number | null>(null);
  useEffect(() => {
    const vv = window.visualViewport;
    const el = ref.current;
    if (!active || !vv || !el) return;
    const fit = () => setRoom(Math.max(160, Math.floor(vv.offsetTop + vv.height - el.getBoundingClientRect().top - 12)));
    fit();
    vv.addEventListener("resize", fit);
    vv.addEventListener("scroll", fit);
    return () => {
      vv.removeEventListener("resize", fit);
      vv.removeEventListener("scroll", fit);
      setRoom(null);
    };
  }, [active, ref]);
  return room;
}

/** Where a sticky sits and how big it's drawn (`k` is the Board's scale; 1 while editing). */
function stickyFrame(s: BoardSticky, { w, h, k, editing }: { w: number; h: number; k: number; editing: boolean }): CSSProperties {
  return {
    // Kept on screen when the window is narrower than where it was put.
    left: `max(0px, min(${s.x}%, calc(100% - ${w * k}px)))`,
    top: `max(0px, min(${s.y}%, calc(100% - ${h * k}px)))`,
    width: w * k,
    // A countdown grows while you edit its dates, then goes back to its size.
    ...(editing && s.kind === "countdown" ? { minHeight: h, maxHeight: "min(560px, 85dvh)" } : { height: h * k }),
    transform: `rotate(${s.rotation}deg)`,
  };
}

const sameGuides = (a: readonly Guide[], b: readonly Guide[]) =>
  a.length === b.length &&
  a.every(
    (g, i) =>
      g.axis === b[i].axis && Math.abs(g.at - b[i].at) < 0.5 && Math.abs(g.from - b[i].from) < 0.5 && Math.abs(g.to - b[i].to) < 0.5,
  );

/** Straight enough to line up with others: within a hair of 0°. */
const isStraight = (r: number) => Math.abs(normalizeAngle(r)) < 0.05;

/** A sticky's box as drawn on the Board, in px (kept on screen, as `stickyFrame` does). */
function drawnBox(s: BoardSticky, rect: DOMRect, scale: number, maxSize: number): Box {
  const w = Math.min(s.w, maxSize) * scale;
  const h = Math.min(s.h, maxSize) * scale;
  return { l: clamp((s.x / 100) * rect.width, 0, rect.width - w), t: clamp((s.y / 100) * rect.height, 0, rect.height - h), w, h };
}

/** Sets an attribute on the page's root while `on`, for CSS elsewhere to step aside. */
function useRootFlag(name: string, on: boolean) {
  useEffect(() => {
    if (!on) return;
    document.documentElement.setAttribute(name, "");
    return () => document.documentElement.removeAttribute(name);
  }, [name, on]);
}

/**
 * Readability wins over keeping the size: when `fit` is set (a delivery just landed), grow
 * taller (then wider) until the text fits, before the next paint. Not a user change, so it
 * doesn't make a temporary sticky permanent.
 */
function useFitToText(
  s: BoardSticky,
  { fit, editing, scale }: { fit: boolean; editing: boolean; scale: number },
  ref: RefObject<HTMLDivElement | null>,
  contentRef: RefObject<HTMLDivElement | null>,
) {
  useLayoutEffect(() => {
    if (!fit) return;
    const el = contentRef.current;
    if (el && !editing) {
      const extra = el.scrollHeight - el.clientHeight;
      if (extra > 1) {
        const want = s.h + extra + 4;
        const h = Math.min(MAX_SIZE, want);
        const w = want > MAX_SIZE ? Math.min(MAX_SIZE, Math.round((s.w * want) / MAX_SIZE)) : s.w;
        // Grown past the bottom of the Board? Move up so it stays on screen.
        const boardH = ref.current?.offsetParent?.clientHeight ?? 0;
        const shown = h * scale;
        const y = boardH && (s.y / 100) * boardH + shown > boardH - 8 ? Math.max(0, ((boardH - shown - 8) / boardH) * 100) : s.y;
        boardStore.setState((b) => ({ stickies: b.stickies.map((x) => (x.id === s.id ? { ...x, h, w, y } : x)) }));
      }
    }
    boardStore.getState().fitted(s.id);
  }, [fit, editing, scale, s.id, s.h, s.w, s.y, s.text, ref, contentRef]);
}

// --- The notice -------------------------------------------------------------

/** How far a sideways swipe takes the notice away, or a quicker flick of at least FLICK_PX. */
const SWIPE_PX = 80;
const FLICK_PX = 30;

/**
 * The notice under the room ("Deleted · Undo", "Your plan is up…"). It fades on
 * its own, and a sideways swipe takes it away sooner: it follows the finger,
 * goes once dragged far enough (or flicked), and springs back otherwise.
 */
function NoticeToast({ notice, onHold }: { notice: NonNullable<BoardState["notice"]>; onHold: (held: boolean) => void }) {
  const [dx, setDx] = useState(0);
  const [dragging, setDragging] = useState(false);
  const start = useRef<{ x: number; t: number; id: number } | null>(null);
  const swiped = useRef(false);
  const dismiss = () => boardStore.getState().dismiss(notice.id);
  const end = (e: ReactPointerEvent, cancelled: boolean) => {
    const s = start.current;
    start.current = null;
    setDragging(false);
    if (!s || e.pointerId !== s.id) return;
    const d = e.clientX - s.x;
    const speed = Math.abs(d) / Math.max(1, performance.now() - s.t);
    if (!cancelled && (Math.abs(d) > SWIPE_PX || (Math.abs(d) > FLICK_PX && speed > 0.5))) {
      setDx(Math.sign(d) * 480);
      setTimeout(dismiss, 160);
    } else setDx(0);
  };
  return (
    <div
      onPointerEnter={() => onHold(true)}
      onPointerLeave={() => onHold(false)}
      onFocus={() => onHold(true)}
      onBlur={() => onHold(false)}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        start.current = { x: e.clientX, t: performance.now(), id: e.pointerId };
        swiped.current = false;
        setDragging(true);
      }}
      onPointerMove={(e) => {
        const s = start.current;
        if (!s || e.pointerId !== s.id) return;
        const d = e.clientX - s.x;
        if (!swiped.current && Math.abs(d) > 6) {
          swiped.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
        }
        if (swiped.current) setDx(d);
      }}
      onPointerUp={(e) => end(e, false)}
      onPointerCancel={(e) => end(e, true)}
      style={{
        transform: dx ? `translateX(${dx}px)` : undefined,
        opacity: dx ? Math.max(0, 1 - Math.abs(dx) / 200) : undefined,
        transition: dragging ? "none" : "transform 220ms cubic-bezier(0.16, 1, 0.3, 1), opacity 220ms ease-out",
      }}
      className={`${TOAST} flex touch-none select-none items-center gap-3`}
    >
      <span>{notice.msg}</span>
      {notice.undo ? (
        <button
          data-undo
          onClick={(e) => {
            // A swipe that started on Undo isn't a tap on it; a key press always is (it has no pointer, so detail is 0).
            if (swiped.current && e.detail > 0) return;
            notice.undo?.();
            dismiss();
            onHold(false);
          }}
          className={TOAST_ACTION}
        >
          Undo
        </button>
      ) : null}
    </div>
  );
}

// --- The Board -------------------------------------------------------------

/** Memoized: the page around it re-renders on every beat of the music. */
export const Board = memo(function Board() {
  const stickies = useBoard((s) => s.stickies);
  const editing = useBoard((s) => s.editing);
  const notice = useBoard((s) => s.notice);
  const fitting = useBoard((s) => s.fitting);
  const vibe = useMemo(() => stickies.find((s) => s.kind === "vibe"), [stickies]);
  const [active, setActive] = useState<string | null>(null);
  // Touch: one sticky at a time shows its handles; a tap anywhere else lets it go.
  const [selected, setSelected] = useState<string | null>(null);
  useEffect(() => {
    if (!selected) return;
    const away = (e: PointerEvent) => {
      if (!(e.target instanceof Element) || !e.target.closest(".board-sticky")) setSelected(null);
    };
    document.addEventListener("pointerdown", away, true);
    return () => document.removeEventListener("pointerdown", away, true);
  }, [selected]);
  const [readout, setReadout] = useState<{ id: string; snapped: boolean } | null>(null);
  const [guides, setGuidesNow] = useState<Guide[]>([]);
  // Dragging calls this on every move: only re-render when the lines actually change.
  const setGuides = (next: Guide[]) => setGuidesNow((cur) => (sameGuides(cur, next) ? cur : next));
  const boardRef = useRef<HTMLDivElement>(null);
  const { scale: boardScale, max: maxSize } = useBoardScale(boardRef);
  const readoutTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(startBoardSync, []);

  // Notices fade on their own (Undo stays 5 s), but not while you're
  // pointing at or focused on one: the clock restarts when you leave.
  const [noticeHeld, setNoticeHeld] = useState(false);
  useEffect(() => {
    if (!notice || noticeHeld) return;
    const t = setTimeout(() => boardStore.getState().dismiss(notice.id), notice.ms ?? (notice.undo ? UNDO_MS : NOTICE_MS));
    return () => clearTimeout(t);
  }, [notice, noticeHeld]);

  const showReadout = (id: string, snapped: boolean, linger: boolean) => {
    setReadout({ id, snapped });
    if (readoutTimer.current) clearTimeout(readoutTimer.current);
    if (linger) readoutTimer.current = setTimeout(() => setReadout(null), 900);
  };

  /**
   * Start a gesture and follow the pointer anywhere on the page. Listeners are
   * attached right here, not in an effect, so even a fast drag's first moves count.
   */
  const begin = (g: Gesture, e: ReactPointerEvent) => {
    e.preventDefault(); // no text selection; also keeps focus, so close any open editor by hand
    const st = boardStore.getState();
    // Focus left inside another sticky (its editor, or a Jam listening) lets go of it.
    const focused = document.activeElement as HTMLElement | null;
    const focusedIn = focused?.closest<HTMLElement>(".board-sticky")?.dataset.stickyId;
    if ((st.editing && st.editing !== g.id) || (focusedIn && focusedIn !== g.id)) focused?.blur();
    st.toFront(g.id);
    setActive(g.id);
    // Touch: the first tap selects; a tap on the Selected sticky starts editing.
    const touch = e.pointerType === "touch";
    const wasSelected = selected === g.id;
    const isJam = (id: string) => st.stickies.find((o) => o.id === id)?.kind === "jam";
    if (touch) setSelected(g.id);
    const x0 = e.clientX,
      y0 = e.clientY;
    let travel = 0;
    let lastX = g.kind === "drag" ? g.dx : 0;
    let lastY = g.kind === "drag" ? g.dy : 0;
    // Where the drag would put the sticky before any Guide snaps it (so a snap never sticks).
    const start = boardStore.getState().stickies.find((x) => x.id === g.id);
    let rawX = start?.x ?? 0;
    let rawY = start?.y ?? 0;
    // The Board doesn't move during a gesture: measure it once, not on every pointer move.
    const boardRect = boardRef.current?.getBoundingClientRect();
    /** The other straight stickies, as drawn, for the Guides (they hold still while this one moves). */
    let others: Box[] | null = null;
    const targets = (rect: DOMRect): Box[] =>
      (others ??= boardStore
        .getState()
        .stickies.filter((o) => o.id !== g.id && o.kind !== "vibe" && isStraight(o.rotation))
        .map((o) => drawnBox(o, rect, boardScale, maxSize)));
    // Only the fingers in this gesture count. A second finger, anywhere, turns a touch drag into a pinch.
    const fingers = new Map<number, Pt>([[e.pointerId, { x: e.clientX, y: e.clientY }]]);
    let pinch: PinchStart | null = null;
    const second = (ev: PointerEvent) => {
      if (ev.pointerType !== "touch" || fingers.size !== 1 || g.kind !== "drag") return;
      // Ours, not the room's: a second finger mustn't flip a lamp or start another gesture.
      ev.stopPropagation();
      ev.preventDefault();
      const s = boardStore.getState().stickies.find((x) => x.id === g.id);
      if (!s) return;
      fingers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
      const [a, b] = [...fingers.values()];
      pinch = { a, b, w0: s.w, h0: s.h, r0: s.rotation, x0: s.x, y0: s.y };
      travel = Infinity; // never a tap
    };
    const move = (ev: PointerEvent) => {
      if (!fingers.has(ev.pointerId)) return;
      fingers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
      travel = Math.max(travel, Math.hypot(ev.clientX - x0, ev.clientY - y0));
      if (pinch) {
        const rect = boardRect;
        if (!rect) return;
        const [a, b] = [...fingers.values()];
        const { snapped, ...frame } = pinchFrame(pinch, a, b, rect, boardScale, maxSize);
        st.update(g.id, frame);
        showReadout(g.id, snapped, false);
      } else if (g.kind === "drag") {
        const rect = boardRect;
        const s = boardStore.getState().stickies.find((x) => x.id === g.id);
        if (!rect || !s) return;
        rawX += ((ev.clientX - lastX) / rect.width) * 100;
        rawY += ((ev.clientY - lastY) / rect.height) * 100;
        lastX = ev.clientX;
        lastY = ev.clientY;
        // Straight stickies snap to the others' edges and centers (Alt turns it off).
        if (isStraight(s.rotation) && !ev.altKey) {
          const box = {
            l: (rawX / 100) * rect.width,
            t: (rawY / 100) * rect.height,
            w: Math.min(s.w, maxSize) * boardScale,
            h: Math.min(s.h, maxSize) * boardScale,
          };
          const snap = snapMove(box, targets(rect));
          st.update(g.id, { x: (snap.box.l / rect.width) * 100, y: (snap.box.t / rect.height) * 100 });
          setGuides(snap.guides);
        } else {
          st.update(g.id, { x: rawX, y: rawY });
          setGuides([]);
        }
      } else if (g.kind === "resize") {
        // Along the sticky's own (tilted) axes, the far side staying put.
        const rect = boardRect;
        if (!rect) return;
        const next = edgeResize(g, ev.clientX - g.px, ev.clientY - g.py, rect, boardScale, maxSize);
        if (isStraight(g.angle) && !ev.altKey) {
          // Only the moving side snaps to the others' lines.
          const box = { l: (next.x / 100) * rect.width, t: (next.y / 100) * rect.height, w: next.w * boardScale, h: next.h * boardScale };
          const snap = snapResize(box, g, targets(rect), MIN_SIZE * boardScale);
          const w = Math.min(maxSize, Math.round(snap.box.w / boardScale));
          const h = Math.min(maxSize, Math.round(snap.box.h / boardScale));
          // A snapped left side keeps the right side where it was.
          const l = g.ex < 0 ? snap.box.l + snap.box.w - w * boardScale : snap.box.l;
          st.update(g.id, { w, h, x: (l / rect.width) * 100, y: (snap.box.t / rect.height) * 100 });
          setGuides(snap.guides);
        } else {
          st.update(g.id, next);
          setGuides([]);
        }
      } else {
        const now = (Math.atan2(ev.clientY - g.cy, ev.clientX - g.cx) * 180) / Math.PI;
        const { angle, snapped } = snapAngle(g.r0 + (now - g.a0));
        st.update(g.id, { rotation: angle });
        showReadout(g.id, snapped, false);
      }
    };
    const up = (ev: PointerEvent) => {
      if (!fingers.has(ev.pointerId)) return;
      if (pinch && ev.type === "pointerup") {
        // One finger lifted: the other carries on dragging from where it is, without a jump.
        fingers.delete(ev.pointerId);
        pinch = null;
        setReadout(null);
        const [rest] = fingers.values();
        lastX = rest.x;
        lastY = rest.y;
        return;
      }
      if (pinch) setReadout(null);
      setActive(null);
      setGuides([]);
      // A tap on a Jam sticky opens its keys instead (its own tap handler).
      if (touch && wasSelected && g.kind === "drag" && ev.type === "pointerup" && travel < TAP_SLOP && !isJam(g.id)) st.setEditing(g.id);
      if (g.kind === "rotate") setReadout(null);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      window.removeEventListener("pointerdown", second, true);
    };
    if (touch) window.addEventListener("pointerdown", second, true);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  const wheelRotate = (s: BoardSticky, e: ReactWheelEvent) => {
    if (!e.altKey) return;
    const { angle, snapped } = snapAngle(s.rotation + e.deltaY * 0.25);
    boardStore.getState().update(s.id, { rotation: angle });
    showReadout(s.id, snapped, true);
  };

  // Stable handlers, so a drag re-renders only the sticky that moves (StickyView is memoized).
  const handlers = useRef({ begin, wheelRotate });
  useLayoutEffect(() => {
    handlers.current = { begin, wheelRotate };
  });
  const onGesture = useCallback((g: Gesture, e: ReactPointerEvent) => handlers.current.begin(g, e), []);
  const onWheel = useCallback((s: BoardSticky, e: ReactWheelEvent) => handlers.current.wheelRotate(s, e), []);

  return (
    <div ref={boardRef} className="pointer-events-none absolute inset-0 z-40">
      <style>{STICKY_CSS + BOARD_CSS + SLIP_CSS + TIMER_CSS + COUNTDOWN_CSS + JAM_CSS}</style>
      {stickies
        .filter((s) => s.kind !== "vibe")
        .map((s) => (
          <StickyView
            key={s.id}
            s={s}
            editing={editing === s.id}
            selected={selected === s.id}
            scale={boardScale}
            maxSize={maxSize}
            lifted={active === s.id}
            fit={fitting.includes(s.id)}
            readout={readout?.id === s.id ? readout : null}
            onGesture={onGesture}
            onWheel={onWheel}
          />
        ))}
      {guides.map((gd, i) => (
        <span
          key={i}
          aria-hidden
          className="board-guide"
          style={
            gd.axis === "v"
              ? { left: gd.at, top: gd.from, height: gd.to - gd.from, width: 1 }
              : { top: gd.at, left: gd.from, width: gd.to - gd.from, height: 1 }
          }
        />
      ))}
      {vibe ? <RequestSlip s={vibe} /> : null}
      {/* Above all page chrome (the code panel, the top bar), and announced. */}
      {typeof document !== "undefined"
        ? createPortal(
            <div className="pointer-events-none fixed inset-x-0 z-[60] flex justify-center px-4" style={{ bottom: TOAST_BOTTOM }}>
              <div role="status" aria-live="polite">
                {notice ? <NoticeToast key={notice.id} notice={notice} onHold={setNoticeHeld} /> : null}
              </div>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
});

const BOARD_CSS = `
/* A Guide: where a dragged sticky lines up with another (the rotation readout's amber, with a dark edge so it shows on any paper). */
.board-guide { position: absolute; z-index: 9999; pointer-events: none; background: #fcd34d; box-shadow: 0 0 0 .5px rgba(0,0,0,.4); }
.board-sticky:hover .sticky-kind, .board-sticky:focus-within .sticky-kind { opacity: 0; }
.paper-swatch:focus-visible { outline: 2px solid currentColor; outline-offset: 1px; }
/* Touch: only the Selected sticky shows its handles (a tap selects it). */
@media (pointer: coarse) {
  .sticky-handle { opacity: 0; pointer-events: none; }
  .board-sticky.is-selected .sticky-handle { opacity: 1; pointer-events: auto; }
  /* Two fingers pinch and twist instead. */
  .sticky-handle-fine { display: none; }
  /* With the rotate handle gone, edit (and Done) takes the top-right corner. */
  .sticky-handle-edit { right: -0.75rem; }
  /* Bigger for a finger: 32px circles (still centred on the corners), each reaching 44px all round. */
  .sticky-handle:not(.sticky-handle-fine) { width: 32px; height: 32px; top: -16px; }
  .sticky-handle:not(.sticky-handle-fine) svg { width: 16px; height: 16px; }
  .sticky-handle:not(.sticky-handle-fine)::after { content: ""; position: absolute; inset: -6px; border-radius: 999px; }
  .sticky-handle[aria-label^="Delete"] { left: -16px; }
  .sticky-handle-edit { right: -16px; }
  /* Move and Tilt, for a finger without dragging: the bottom corners. */
  .sticky-handle.sticky-handle-tap { display: flex; top: auto; bottom: -16px; }
  .sticky-handle-move { left: -16px; }
  .sticky-handle-tilt { right: -16px; }
}
.sticky-handle-tap { display: none; }
.sticky-move-hint { position: absolute; left: 50%; bottom: -44px; transform: translateX(-50%); z-index: 10; white-space: nowrap; padding: 3px 10px; border-radius: 999px; background: rgba(28,25,23,.9); color: #fffbeb; font: 600 12px/1.4 ui-sans-serif, system-ui, sans-serif; pointer-events: none; }
.board-sticky.is-selected .sticky-kind { opacity: 0; }
/* The reach: on the Selected sticky (touch) or under a mouse, the edges extend just past the paper. */
.sticky-reach { position: absolute; left: -14px; right: -14px; bottom: -14px; top: 30%; z-index: -1; display: none; }
.board-sticky.is-selected .sticky-reach { display: block; }
@media (hover: hover) { .board-sticky:hover .sticky-reach { display: block; } }
/* Over an edge, the cursor says which way it resizes. */
.board-sticky[data-edge="l"] .sticky-paper, .board-sticky[data-edge="r"] .sticky-paper { cursor: ew-resize; }
.board-sticky[data-edge="b"] .sticky-paper { cursor: ns-resize; }
.board-sticky[data-edge="lb"] .sticky-paper { cursor: nesw-resize; }
.board-sticky[data-edge="rb"] .sticky-paper { cursor: nwse-resize; }
:root[data-sticky-editing] .pinned-notes, :root[data-sticky-editing] .request-slip { visibility: hidden; }
/* A scroller resets touch-action, so a finger on the text would scroll it (and cancel the drag). Touch drags the sticky; the text scrolls with the wheel or while editing. */
.sticky-scroll, .sticky-scroll * { touch-action: none; }
.sticky-paper.is-lifted { box-shadow: 0 2px 4px rgba(0,0,0,.15), 0 22px 32px -10px rgba(0,0,0,.45); }
.sticky-md table { width: 100%; }
.sticky-md th, .sticky-md td { height: 1.7em; min-width: 2em; text-align: left; }
.sticky-md li.board-task { list-style: none; margin-left: -1.1em; display: flex; gap: .45em; align-items: flex-start; }
.sticky-md li.board-task input { margin: .2em 0 0; accent-color: currentColor; cursor: pointer; }
/* A finger needs 24px: drawn that size however far the Board shrinks the note, up to about twice the text (a full-size note in edit gets the whole 24px). */
@media (pointer: coarse) {
  .sticky-md li.board-task input { flex-shrink: 0; width: min(calc(24px / var(--z, 1)), 1.9em); height: min(calc(24px / var(--z, 1)), 1.9em); margin-top: -.15em; }
}
.board-fresh {
  display: inline-flex; align-items: center; gap: 4px; margin-top: .6em; padding: 2px 8px; border-radius: 999px;
  border: 1px solid color-mix(in srgb, currentColor 35%, transparent); background: transparent; color: inherit;
  font: 600 11px/1.4 ui-sans-serif, system-ui, sans-serif; opacity: .8; cursor: pointer;
}
.board-fresh:hover { opacity: 1; background: rgba(0,0,0,.06); }
.board-fresh:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; opacity: 1; }
.board-fresh[aria-pressed="true"] { opacity: 1; background: color-mix(in srgb, currentColor 12%, transparent); }
.plan-foot { margin-top: .5em; display: flex; flex-direction: column; align-items: flex-start; gap: .35em; }
.plan-tomorrow { font-size: 12px; opacity: .9; }
.plan-level { font-size: 11px; opacity: .8; margin: .3em 0 0; }
.plan-level button { text-decoration: underline; text-underline-offset: 2px; }
.plan-lowday { font-size: 12px; font-weight: 600; margin-bottom: .4em; padding: 3px 8px; border-radius: 6px; background: rgba(0,0,0,.06); }
.plan-lowday ul { margin: .25em 0 .1em; font-size: 13px; font-weight: 400; }
.plan-soon { margin: .2em 0 0; font-size: 12px; font-weight: 400; }
.plan-why { display: flex; gap: 4px; align-items: flex-start; font: italic 12px/1.35 ui-sans-serif, system-ui, sans-serif; opacity: .85; }
.plan-why button:not(.plan-why-text) { opacity: 0; padding: 0 3px; font-style: normal; line-height: 1; border-radius: 3px; }
.plan-why:hover button, .plan-why button:focus-visible { opacity: 1; }
@media (hover: none) { .plan-why button:not(.plan-why-text) { opacity: .8; } }
.plan-why-text { font: inherit; color: inherit; text-align: start; border-radius: 3px; cursor: inherit; }
.plan-why-text:focus-visible { outline: 2px solid currentColor; outline-offset: 1px; }
.plan-why-tab { font: italic 12px/1.3 ui-sans-serif, system-ui, sans-serif; opacity: .75; padding: 0 4px; border-radius: 3px; }
.plan-why-tab:hover, .plan-why-tab:focus-visible { opacity: .9; }
.plan-why-edit { width: 100%; font: italic 11px/1.35 ui-sans-serif, system-ui, sans-serif; background: rgba(255,255,255,.5); border-radius: 4px; padding: 2px 4px; color: inherit; }
`;
