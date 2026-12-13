"use client";

/**
 * The request slip: how you tell the room what to become.
 *
 * It's the Board's one permanent paper, made like the stickies but kept
 * straight and docked bottom-left. Its text is your last sent request.
 * Editing it works on a draft, so the slip never claims a request that wasn't
 * sent: Escape discards the draft, and clicking away keeps it marked "not
 * sent yet".
 *
 * Under the request, one line says where the build is (Building…, Built
 * 2:14 PM, or Didn't send with Retry), beside a quiet Send button.
 */

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import type { BoardSticky } from "./model";
import { MAX_CHARS } from "./model";
import { keepDraft, sendRequest, useRequest, type RequestStatus } from "./request";
import { BACK_CSS, SlipBack } from "./SlipBack";
import { boardStore, useBoard } from "./store";
import { isResting } from "../resting";

const INK = "#2b4a8b";
/** Line height of the request, and how many lines the writing area shows. */
const LINE = 18;
const MIN_LINES = 2;
const MAX_LINES = 6;
const ERROR_INK = "#a3352a";

/** The slip's paper: the stickies' construction, in a cream the model never posts. */
const SLIP_PAPER = { bg: "#fbf7ec", ink: "#2a2f45", edge: "#efe6cf" } as const;

const slipPaper: CSSProperties = {
  color: SLIP_PAPER.ink,
  backgroundColor: SLIP_PAPER.bg,
  backgroundImage: [
    `linear-gradient(to bottom, ${SLIP_PAPER.edge} 0, ${SLIP_PAPER.edge} 14px, transparent 14px)`,
    "linear-gradient(135deg, transparent 0%, transparent 78%, rgba(0,0,0,0.07) 100%)",
    "radial-gradient(rgba(0,0,0,0.035) 1px, transparent 1px)",
  ].join(","),
  backgroundSize: "100% 100%, 100% 100%, 4px 4px",
  borderBottomRightRadius: "18px 6px",
};

const time = (at: number) => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

function announce(status: RequestStatus): string {
  switch (status.kind) {
    case "building":
      return "Building your room…";
    case "built":
      return "Your room is ready.";
    case "error":
      return "Your request didn't reach the room. Use Retry to send it again.";
    default:
      return "";
  }
}

function ReturnIcon() {
  return (
    <svg aria-hidden width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M13 3v5a2 2 0 0 1-2 2H3" />
      <path d="M6 7 3 10l3 3" />
    </svg>
  );
}

/** What the slip's footer reads from: the build, the saved room, and your writing. */
interface SlipState {
  status: RequestStatus;
  saved: string | null;
  shown: string;
  editing: boolean;
  unsent: boolean;
}

/** One line: where the build is, or what you can do next. `error` inks it red. */
function slipLine({ status, saved, shown, editing, unsent }: SlipState): { text: string; error: boolean } {
  const say = (text: string, error = false) => ({ text, error });
  if (status.kind === "building") return say(editing || unsent ? "Building… you can send this once it's done." : "Building…");
  if (editing) return say("Enter sends · Esc cancels");
  if (unsent) return say("Not sent yet.");
  if (status.kind === "error") return say(isResting(status.message) ? "The AI is resting. Try again in a few minutes." : "Didn't send.", true);
  if (status.kind === "built") return say(saved ? "Playing. Tap to write your own." : `Built ${time(status.at)}`);
  return say(shown.trim() ? "Tap to change the room." : "Tap to write what you'd like.");
}

interface SlipAction {
  label: "Send" | "Retry";
  ink: string;
  onClick: () => void;
  disabled: boolean;
  name: string;
  title?: string;
}

/** The one button: Send while there's something to send, Retry after a failure. */
function slipAction({ status, shown, editing, unsent }: SlipState, send: () => void): SlipAction | null {
  const building = status.kind === "building";
  if (editing || unsent) {
    return { label: "Send", ink: INK, onClick: send, disabled: building || !shown.trim(), name: building ? "Send (once the room is built)" : "Send to the room" };
  }
  if (status.kind === "error") {
    return { label: "Retry", ink: ERROR_INK, onClick: () => void sendRequest(status.prompt), disabled: false, name: "Send your request again", title: status.message };
  }
  return null;
}

/** The request as it reads when you're not writing: a saved room's name, your words, or a prompt to write. */
function ShownRequest({ saved, shown, unsent, onClick }: { saved: string | null; shown: string; unsent: boolean; onClick: () => void }) {
  const written = shown.trim() !== "";
  const fromAi = useRequest((r) => r.fromAi);
  const byAi = !unsent && fromAi !== null && fromAi === shown.trim();
  let label = "Write a room request";
  let body = <span className="slip-placeholder">a treehouse in a thunderstorm…</span>;
  if (saved !== null) {
    label = `Playing a saved room: ${saved}. Write your own request.`;
    body = (
      <span>
        {saved} <span className="slip-muted">· saved room</span>
      </span>
    );
  } else if (written) {
    label = `Change the room request${byAi ? " your AI sent" : ""}: ${shown}`;
    body = (
      <span className={unsent ? "opacity-70" : undefined}>
        {shown}
        {byAi ? <span className="slip-muted"> · from your AI</span> : null}
      </span>
    );
  }
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className="slip-text flex w-full cursor-text items-start text-left outline-none"
      style={{ minHeight: MIN_LINES * LINE }}
    >
      {body}
    </button>
  );
}

/** Under the request: where the build is, beside the Send or Retry button. */
function SlipFoot({ slip, onSend }: { slip: SlipState; onSend: () => void }) {
  const line = slipLine(slip);
  const action = slipAction(slip, onSend);
  return (
    <div className="slip-foot">
      <p className="slip-note" style={line.error ? { color: ERROR_INK } : undefined}>
        {line.text}
      </p>
      {action ? (
        <button
          type="button"
          aria-label={action.name}
          disabled={action.disabled}
          // pointerdown + preventDefault keeps the textarea focused until the click lands
          onPointerDown={(e) => e.preventDefault()}
          onClick={action.onClick}
          className="slip-send"
          style={{ color: action.ink }}
          title={action.title}
        >
          <span>{action.label}</span>
          <ReturnIcon />
        </button>
      ) : null}
    </div>
  );
}

export function RequestSlip({ s }: { s: BoardSticky }) {
  const editing = useBoard((b) => b.editing === s.id);
  const status = useRequest((r) => r.status);
  const saved = useRequest((r) => r.saved);
  const [draft, setDraft] = useState<string | null>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  /** Front: your request. Back: the room's settings by hand. */
  const [side, setSide] = useState<"front" | "back">("front");
  const [turns, setTurns] = useState(0);
  const flipRef = useRef<HTMLButtonElement>(null);
  const doneRef = useRef<HTMLButtonElement>(null);
  const turn = (to: "front" | "back") => {
    if (to === "back") stopEdit();
    setSide(to);
    setTurns((n) => n + 1);
  };

  // The back is a little wider.
  useEffect(() => {
    const root = document.documentElement.style;
    if (side === "back") root.setProperty("--slip-w", "min(340px, calc(100vw - 2rem))");
    else root.removeProperty("--slip-w");
    // Focus follows a turn you made (never the first paint): the button you
    // pressed is gone, so hand focus to its counterpart on the other side.
    if (turns > 0) (side === "back" ? doneRef : flipRef).current?.focus();
    return () => {
      root.removeProperty("--slip-w");
    };
  }, [side, turns]);

  const shown = draft ?? s.text;
  const unsent = draft !== null && draft.trim() !== s.text.trim();

  // Starting an edit selects everything, so typing replaces the last request.
  useEffect(() => {
    if (!editing) return;
    const el = textRef.current;
    if (!el) return;
    el.focus();
    el.select();
  }, [editing]);

  // The textarea is exactly as tall as its text (2–6 lines), like the shown
  // request, so the slip doesn't jump when you start writing.
  useLayoutEffect(() => {
    const el = textRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(MAX_LINES * LINE, Math.max(MIN_LINES * LINE, el.scrollHeight))}px`;
  }, [editing, shown]);

  // When the request changes underneath (sent, or synced from another tab),
  // an unsent draft is kept: your writing is never thrown away. Adjusted
  // during render, so the slip never paints the stale draft first.
  const [lastText, setLastText] = useState(s.text);
  if (s.text !== lastText) {
    setLastText(s.text);
    setDraft((d) => keepDraft(d, lastText, s.text));
  }

  const startEdit = () => {
    if (draft === null) setDraft(s.text);
    boardStore.getState().setEditing(s.id);
  };
  const stopEdit = () => {
    if (boardStore.getState().editing === s.id) boardStore.getState().setEditing(null);
  };
  const discard = () => {
    setDraft(null);
    stopEdit();
  };
  const send = () => {
    if (!sendRequest(shown)) return;
    setDraft(null);
    stopEdit();
  };

  const slip: SlipState = { status, saved, shown, editing, unsent };
  // A saved room shows its name; your own words stay underneath.
  const showSaved = saved !== null && !editing && !unsent;

  return (
    <section
      data-keep-clear
      aria-label="Room request"
      className="request-slip pointer-events-auto absolute bottom-4 left-4"
    >
      {/* The turn animates a wrapper, never the paper itself: a transform on the paper would make it a
          stacking context and paint its shadow pieces (z-index -1) on top of its own background. */}
      <div key={turns} className={`slip-turn ${turns > 0 ? "is-turning" : ""}`}>
      <div className="slip-card sticky-paper" style={slipPaper}>
        {side === "back" ? (
          <SlipBack onDone={() => turn("front")} doneRef={doneRef} />
        ) : (
        <>
        <div className="slip-top">
          <h2 className="slip-head">Make the room…</h2>
          <button
            ref={flipRef}
            type="button"
            onClick={() => turn("back")}
            aria-label="Fine-tune the room: music, players, ambience, light and the board"
            className="slip-flip"
          >
            Fine-tune
          </button>
        </div>

        {editing ? (
          <textarea
            ref={textRef}
            value={shown}
            maxLength={MAX_CHARS}
            rows={MIN_LINES}
            aria-label="Your request. Enter sends it, Shift+Enter starts a new line, Escape cancels."
            placeholder="a treehouse in a thunderstorm…"
            onChange={(e) => setDraft(e.target.value)}
            onBlur={stopEdit}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                discard();
              } else if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                send();
              }
            }}
            className="slip-text block w-full resize-none bg-transparent outline-none"
          />
        ) : (
          <ShownRequest saved={showSaved ? saved : null} shown={shown} unsent={unsent} onClick={startEdit} />
        )}

        <SlipFoot slip={slip} onSend={send} />
        </>
        )}
      </div>
      </div>
      <p className="sr-only" aria-live="polite">
        {announce(status)}
      </p>
    </section>
  );
}

export const SLIP_CSS = BACK_CSS + `
:root { --slip-w: min(280px, calc(100vw - 2rem)); }
.request-slip { z-index: 5; width: var(--slip-w); perspective: 900px; }
.slip-card { position: relative; padding: 20px 16px 10px; }
.slip-turn.is-turning { animation: slip-turn 280ms cubic-bezier(0.16, 1, 0.3, 1) backwards; transform-origin: 50% 100%; }
@keyframes slip-turn { from { transform: rotateY(-75deg); opacity: .2; } to { transform: rotateY(0); opacity: 1; } }
.slip-top { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; margin: 0 0 2px; }
.slip-head { margin: 0; font-size: 12px; font-weight: 600; color: #5c5446; }
.slip-flip {
  min-height: 32px; padding: 0 2px; background: none; border: 0; cursor: pointer;
  font-size: 12px; font-weight: 600; color: ${INK}; text-decoration: underline; text-underline-offset: 3px;
}
.slip-flip:focus-visible { outline: 2px solid ${INK}; outline-offset: 2px; }
.slip-text {
  font-size: 13px; line-height: ${LINE}px; color: ${SLIP_PAPER.ink};
  max-height: ${MAX_LINES * LINE}px; overflow-y: auto; white-space: pre-wrap; overflow-wrap: anywhere;
}
.slip-text:focus-visible { box-shadow: 0 0 0 2px ${INK}55; border-radius: 2px; }
.slip-text::placeholder, .slip-placeholder { color: #6f6a7f; }
.slip-text::selection, .slip-text *::selection { background: rgba(43,74,139,.2); color: #1d2a4f; }
.slip-muted { color: #6b6478; }
.slip-foot { display: flex; align-items: center; gap: 8px; min-height: 44px; margin-top: 4px; }
.slip-note { flex: 1; margin: 0; font-size: 12px; line-height: 1.35; color: #5c5446; font-variant-numeric: tabular-nums; }
.slip-send {
  display: inline-flex; align-items: center; justify-content: center; gap: 5px; flex: none;
  min-width: 44px; min-height: 44px; margin-right: -8px; padding: 0 8px;
  border: 0; border-radius: 4px; background: transparent;
  font-size: 13px; font-weight: 600;
}
.slip-send:enabled { cursor: pointer; }
.slip-send:enabled:hover { background: rgba(43,74,139,.08); }
.slip-send:focus-visible { outline: 2px solid currentColor; outline-offset: -2px; }
.slip-send:disabled { opacity: .45; cursor: default; }
@media (prefers-reduced-motion: reduce) {
  .slip-card.is-turning { animation: slip-fade 120ms ease-out both; }
  @keyframes slip-fade { from { opacity: 0; } to { opacity: 1; } }
}
`;
