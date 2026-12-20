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
 *
 * On a phone the slip folds away into a strip (the last request and a dot for
 * the build) so the room has the screen: a build starting opens it, a build
 * finishing folds it, and the strip or ⌄ toggles it by hand.
 */

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type Ref, type RefObject } from "react";
import type { BoardSticky } from "./model";
import { MAX_CHARS } from "./model";
import { keepDraft, sendRequest, useRequest, voteOnReply, type RequestStatus } from "./request";
import { FEEDBACK_REASONS } from "../feedback";
import { BACK_CSS, SlipBack } from "./SlipBack";
import { boardStore, useBoard } from "./store";
import { isResting } from "../resting";
import { PHONE, useMediaQuery } from "../media";

const INK = "var(--color-ink-blue)";
/** Line height of the request, and how many lines the writing area shows. */
const LINE = 18;
const MIN_LINES = 2;
const MAX_LINES = 6;
const ERROR_INK = "#a3352a";

/** The slip's paper: the stickies' construction, in a cream the model never posts. */
const SLIP_PAPER = { bg: "var(--color-paper)", ink: "var(--color-ink)", edge: "#efe6cf" } as const;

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
    <svg
      aria-hidden
      width="13"
      height="13"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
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
  if (status.kind === "error")
    return say(isResting(status.message) ? "The AI is resting. Try again in a few minutes." : "Didn't send.", true);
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
    return {
      label: "Send",
      ink: INK,
      onClick: send,
      disabled: building || !shown.trim(),
      name: building ? "Send (once the room is built)" : "Send to the room",
    };
  }
  if (status.kind === "error") {
    return {
      label: "Retry",
      ink: ERROR_INK,
      onClick: () => void sendRequest(status.prompt),
      disabled: false,
      name: "Send your request again",
      title: status.message,
    };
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

const ChevronIcon = ({ up }: { up?: boolean }) => (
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
    <path d={up ? "m4 10 4-4 4 4" : "m4 6 4 4 4-4"} />
  </svg>
);

/** The slip folded away (phones): one line of paper with the last request and a dot for the build. The whole strip opens it. */
function SlipStrip({
  request,
  line,
  busy,
  onOpen,
  stripRef,
}: {
  request: string;
  line: { text: string; error: boolean };
  busy: boolean;
  onOpen: () => void;
  stripRef: Ref<HTMLButtonElement>;
}) {
  return (
    <button
      ref={stripRef}
      type="button"
      onClick={onOpen}
      className="slip-strip sticky-paper"
      style={slipPaper}
      aria-label={`Make the room: ${request}. ${line.text} Open the slip.`}
    >
      <span className="slip-strip-text">
        <span className="slip-head">Make the room…</span>
        <span className="slip-strip-request">{request}</span>
      </span>
      <span aria-hidden className={`slip-dot ${busy ? "is-busy" : line.error ? "is-error" : ""}`} />
      <ChevronIcon up />
    </button>
  );
}

/** Under the request: where the build is, beside the Send or Retry button. */
/**
 * The 👎 on a built reply, and once pressed the reasons to pick from (one, or
 * none). Tapping the picked reason again leaves a plain 👎; tapping 👎 again
 * takes it back. It's there until the next request (see voteOnReply).
 */
function ReplyVote() {
  const vote = useRequest((r) => r.reply?.vote ?? null);
  const down = vote !== null;
  return (
    <button
      type="button"
      aria-pressed={down}
      aria-label={down ? "You didn't like this room. Take it back" : "Didn't like this room"}
      title={down ? "Take it back" : "Didn't like this room"}
      onClick={() => voteOnReply(down ? null : "down")}
      className="slip-vote"
    >
      <span aria-hidden>👎</span>
    </button>
  );
}

function VoteReasons() {
  const vote = useRequest((r) => r.reply?.vote ?? null);
  if (vote === null) return null;
  return (
    <div role="group" aria-label="What was off? (optional)" className="slip-reasons">
      <span className="slip-reasons-ask">Thanks. What was off?</span>
      {FEEDBACK_REASONS.map((r) => (
        <button
          key={r.id}
          type="button"
          aria-pressed={vote === r.id}
          onClick={() => voteOnReply(vote === r.id ? "down" : r.id)}
          className="slip-reason"
        >
          {r.label}
        </button>
      ))}
    </div>
  );
}

/** Whether the slip offers a 👎: a reply of yours has built, and you're not writing the next one. */
function useVotable({ status, saved, editing, unsent }: SlipState): boolean {
  const reply = useRequest((r) => r.reply !== null);
  return reply && status.kind === "built" && saved === null && !editing && !unsent;
}

function SlipFoot({ slip, onSend }: { slip: SlipState; onSend: () => void }) {
  const line = slipLine(slip);
  const action = slipAction(slip, onSend);
  const votable = useVotable(slip);
  return (
    <>
      <div className="slip-foot">
        <p className="slip-note" style={line.error ? { color: ERROR_INK } : undefined}>
          {line.text}
        </p>
        {votable ? <ReplyVote /> : null}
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
      {votable ? <VoteReasons /> : null}
    </>
  );
}

/** Which side faces you (front: your request; back: the room's settings by hand), and how many times you've turned it. */
function useSlipSide(flipRef: RefObject<HTMLButtonElement | null>, doneRef: RefObject<HTMLButtonElement | null>) {
  const [side, setSide] = useState<"front" | "back">("front");
  const [turns, setTurns] = useState(0);

  // The back is a little wider.
  useEffect(() => {
    const root = document.documentElement.style;
    if (side === "back") root.setProperty("--slip-w", "min(340px, calc(100vw - 2rem))");
    else root.removeProperty("--slip-w");
    // While fine-tuning, a phone gives the slip the screen: the pinned notes step aside (see SLIP_CSS).
    document.documentElement.toggleAttribute("data-fine-tune", side === "back");
    // Focus follows a turn you made (never the first paint): the button you
    // pressed is gone, so hand focus to its counterpart on the other side.
    if (turns > 0) (side === "back" ? doneRef : flipRef).current?.focus();
    return () => {
      root.removeProperty("--slip-w");
      document.documentElement.removeAttribute("data-fine-tune");
    };
  }, [side, turns, flipRef, doneRef]);

  const turnTo = (to: "front" | "back") => {
    setSide(to);
    setTurns((n) => n + 1);
  };
  return { side, turns, turnTo };
}

/**
 * Phones: the slip folds into a strip. A room that has built opens folded; a
 * build starting opens it and a build finishing folds it again.
 */
function useSlipFold(
  kind: RequestStatus["kind"],
  stripRef: RefObject<HTMLButtonElement | null>,
  flipRef: RefObject<HTMLButtonElement | null>,
) {
  const [folded, setFolded] = useState(kind === "built");
  const [folds, setFolds] = useState(0);
  const [lastKind, setLastKind] = useState(kind);
  if (kind !== lastKind) {
    setLastKind(kind);
    if (kind === "building") setFolded(false);
    if (kind === "built") setFolded(true);
  }

  // Focus follows a fold you made: the control you pressed is gone.
  useEffect(() => {
    if (folds > 0) (folded ? stripRef : flipRef).current?.focus();
  }, [folds, folded, stripRef, flipRef]);

  /** Fold or open by hand: focus follows to the counterpart control. */
  const fold = (to: boolean) => {
    setFolded(to);
    setFolds((n) => n + 1);
  };
  return { folded, fold };
}

/**
 * Your writing, before it's sent. When the request changes underneath (sent,
 * or synced from another tab), an unsent draft is kept: your writing is never
 * thrown away. Adjusted during render, so the slip never paints the stale draft first.
 */
function useDraft(text: string) {
  const [draft, setDraft] = useState<string | null>(null);
  const [lastText, setLastText] = useState(text);
  if (text !== lastText) {
    setLastText(text);
    setDraft((d) => keepDraft(d, lastText, text));
  }
  return [draft, setDraft] as const;
}

/** The front's heading, with Fine-tune and (on a phone) the fold. */
function SlipTop({
  phone,
  flipRef,
  onFlip,
  onFold,
}: {
  phone: boolean;
  flipRef: Ref<HTMLButtonElement>;
  onFlip: () => void;
  onFold: () => void;
}) {
  return (
    <div className="slip-top">
      <h2 className="slip-head">Make the room…</h2>
      <button
        ref={flipRef}
        type="button"
        onClick={onFlip}
        aria-label="Fine-tune the room: music, players, ambience, light and the board"
        className="slip-flip"
      >
        Fine-tune
      </button>
      {phone ? (
        <button type="button" onClick={onFold} className="slip-fold" aria-label="Fold the slip away" title="Fold away (Escape)">
          <ChevronIcon />
        </button>
      ) : null}
    </div>
  );
}

/** Writing the request: Enter sends, Shift+Enter starts a new line, Escape cancels. */
function RequestEditor({
  textRef,
  value,
  onChange,
  onBlur,
  onCancel,
  onSend,
}: {
  textRef: Ref<HTMLTextAreaElement>;
  value: string;
  onChange: (text: string) => void;
  onBlur: () => void;
  onCancel: () => void;
  onSend: () => void;
}) {
  return (
    <textarea
      ref={textRef}
      value={value}
      maxLength={MAX_CHARS}
      rows={MIN_LINES}
      aria-label="Your request. Enter sends it, Shift+Enter starts a new line, Escape cancels."
      placeholder="a treehouse in a thunderstorm…"
      onChange={(e) => onChange(e.target.value)}
      onBlur={onBlur}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          onCancel();
        } else if (e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
          onSend();
        }
      }}
      className="slip-text block w-full resize-none bg-transparent outline-none"
    />
  );
}

/** The front of the slip: the heading, your request (or the box you write it in), and where the build is. */
function SlipFront({
  slip,
  phone,
  flipRef,
  textRef,
  onFlip,
  onFold,
  onWrite,
  onChange,
  onBlur,
  onCancel,
  onSend,
}: {
  slip: SlipState;
  phone: boolean;
  flipRef: Ref<HTMLButtonElement>;
  textRef: Ref<HTMLTextAreaElement>;
  onFlip: () => void;
  onFold: () => void;
  onWrite: () => void;
  onChange: (text: string) => void;
  onBlur: () => void;
  onCancel: () => void;
  onSend: () => void;
}) {
  const { saved, shown, editing, unsent } = slip;
  // A saved room shows its name; your own words stay underneath.
  const showSaved = saved !== null && !editing && !unsent;
  return (
    <>
      <SlipTop phone={phone} flipRef={flipRef} onFlip={onFlip} onFold={onFold} />
      {editing ? (
        <RequestEditor textRef={textRef} value={shown} onChange={onChange} onBlur={onBlur} onCancel={onCancel} onSend={onSend} />
      ) : (
        <ShownRequest saved={showSaved ? saved : null} shown={shown} unsent={unsent} onClick={onWrite} />
      )}
      <SlipFoot slip={slip} onSend={onSend} />
    </>
  );
}

export function RequestSlip({ s }: { s: BoardSticky }) {
  const editing = useBoard((b) => b.editing === s.id);
  const status = useRequest((r) => r.status);
  const saved = useRequest((r) => r.saved);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const flipRef = useRef<HTMLButtonElement>(null);
  const doneRef = useRef<HTMLButtonElement>(null);
  const stripRef = useRef<HTMLButtonElement>(null);
  const phone = useMediaQuery(PHONE);
  const { side, turns, turnTo } = useSlipSide(flipRef, doneRef);
  const { folded, fold } = useSlipFold(status.kind, stripRef, flipRef);
  const [draft, setDraft] = useDraft(s.text);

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

  const startEdit = () => {
    if (draft === null) setDraft(s.text);
    boardStore.getState().setEditing(s.id);
  };
  const stopEdit = () => {
    if (boardStore.getState().editing === s.id) boardStore.getState().setEditing(null);
  };
  const turn = (to: "front" | "back") => {
    if (to === "back") stopEdit();
    turnTo(to);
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
  // Writing or fine-tuning always shows the whole slip.
  const strip = phone && folded && side === "front" && !editing;

  return (
    <section
      data-keep-clear
      aria-label="Room request"
      className={`request-slip pointer-events-auto absolute bottom-4 left-4 ${side === "back" ? "is-back" : ""}`}
      onKeyDown={(e) => {
        // Escape on a phone folds the slip (writing handles its own Escape first).
        if (e.key === "Escape" && phone && !e.defaultPrevented && side === "front" && !editing && !folded) {
          e.preventDefault();
          fold(true);
        }
      }}
    >
      {strip ? (
        <SlipStrip
          request={showSaved ? saved! : shown || "a treehouse in a thunderstorm…"}
          line={slipLine(slip)}
          busy={status.kind === "building"}
          onOpen={() => fold(false)}
          stripRef={stripRef}
        />
      ) : (
        // The turn animates a wrapper, never the paper itself: a transform on the paper would make it a
        // stacking context and paint its shadow pieces (z-index -1) on top of its own background.
        <div key={turns} className={`slip-turn ${turns > 0 ? "is-turning" : ""}`}>
          <div className="slip-card sticky-paper" style={slipPaper}>
            {side === "back" ? (
              <SlipBack onDone={() => turn("front")} doneRef={doneRef} />
            ) : (
              <SlipFront
                slip={slip}
                phone={phone}
                flipRef={flipRef}
                textRef={textRef}
                onFlip={() => turn("back")}
                onFold={() => fold(true)}
                onWrite={startEdit}
                onChange={setDraft}
                onBlur={stopEdit}
                onCancel={discard}
                onSend={send}
              />
            )}
          </div>
        </div>
      )}
      <p className="sr-only" aria-live="polite">
        {announce(status)}
      </p>
    </section>
  );
}

export const SLIP_CSS =
  BACK_CSS +
  `
:root { --slip-w: min(280px, calc(100vw - 2rem)); }
.request-slip { z-index: 5; width: var(--slip-w); perspective: 900px; }
.slip-card { position: relative; padding: 20px 16px 10px; }
.slip-turn.is-turning { animation: slip-turn 280ms cubic-bezier(0.16, 1, 0.3, 1) backwards; transform-origin: 50% 100%; }
@keyframes slip-turn { from { transform: rotateY(-75deg); opacity: .2; } to { transform: rotateY(0); opacity: 1; } }
.slip-top { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; margin: 0 0 2px; }
.slip-head { margin: 0; font-size: 12px; font-weight: 600; color: var(--color-ink-muted); }
.slip-flip {
  min-height: 32px; padding: 0 2px; background: none; border: 0; cursor: pointer;
  font-size: 12px; font-weight: 600; color: ${INK}; text-decoration: underline; text-underline-offset: 3px;
}
.slip-flip:focus-visible { outline: 2px solid ${INK}; outline-offset: 2px; }
.slip-fold {
  display: inline-flex; align-items: center; justify-content: center; min-width: 32px; min-height: 32px;
  background: none; border: 0; border-radius: 4px; color: ${INK}; cursor: pointer;
}
.slip-fold:hover { background: rgba(43,74,139,.08); }
.slip-fold:focus-visible { outline: 2px solid ${INK}; outline-offset: 2px; }
/* Phones: the slip's controls line up from the left, clear of the pinned notes on the right. */
@media ${PHONE} {
  .slip-top { justify-content: flex-start; gap: 12px; }
  /* Fine-tune is a sheet across the bottom of the screen, Done first; the pinned notes wait until Done. */
  /* The Radio is a bar on the bottom edge (it sets --radio-h): the slip sits just above it. */
  .request-slip { bottom: calc(var(--radio-h, 0px) + 8px); }
  .request-slip.is-back { left: 0; right: 0; bottom: var(--radio-h, 0px); width: auto; }
  .request-slip.is-back .slip-back { max-height: calc(100dvh - 7rem - var(--radio-h, 0px)); }
  .request-slip.is-back .slip-card { padding-bottom: calc(10px + env(safe-area-inset-bottom, 0px)); }
  .back-top { justify-content: flex-start; gap: 12px; }
  .back-done { order: -1; margin: 0 0 0 -8px; }
  :root[data-fine-tune] .pinned-notes { visibility: hidden; }
}
.slip-strip {
  display: flex; align-items: center; gap: 10px; width: var(--slip-w); min-height: 48px; padding: 6px 14px;
  border: 0; text-align: left; color: ${INK}; cursor: pointer;
}
.slip-strip:focus-visible { outline: 2px solid ${INK}; outline-offset: 2px; }
.slip-strip-text { display: flex; flex-direction: column; flex: 1; min-width: 0; }
.slip-strip-request { font-size: 13px; line-height: ${LINE}px; color: ${SLIP_PAPER.ink}; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.slip-dot { flex: none; width: 8px; height: 8px; border-radius: 999px; background: #4f7a4a; }
.slip-dot.is-busy { background: #c08a2b; animation: slip-pulse 1.2s ease-in-out infinite; }
.slip-dot.is-error { background: ${ERROR_INK}; }
@keyframes slip-pulse { 50% { opacity: .35; } }
.slip-text {
  font-size: 13px; line-height: ${LINE}px; color: ${SLIP_PAPER.ink};
  max-height: ${MAX_LINES * LINE}px; overflow-y: auto; white-space: pre-wrap; overflow-wrap: anywhere;
}
.slip-text:focus-visible { box-shadow: 0 0 0 2px ${INK}; border-radius: 2px; }
.slip-text::placeholder, .slip-placeholder { color: #6f6a7f; }
.slip-text::selection, .slip-text *::selection { background: rgba(43,74,139,.2); color: #1d2a4f; }
.slip-muted { color: #6b6478; }
.slip-foot { display: flex; align-items: center; gap: 8px; min-height: 44px; margin-top: 4px; }
.slip-note { flex: 1; margin: 0; font-size: 12px; line-height: 1.35; color: var(--color-ink-muted); font-variant-numeric: tabular-nums; }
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
.slip-vote {
  display: inline-flex; align-items: center; justify-content: center; flex: none;
  min-width: 44px; min-height: 44px; margin-right: -8px; padding: 0;
  border: 0; border-radius: 4px; background: transparent; cursor: pointer;
  font-size: 15px; filter: grayscale(1); opacity: .55; transition: opacity 120ms, filter 120ms;
}
.slip-vote:hover { opacity: .85; background: rgba(43,74,139,.08); }
.slip-vote[aria-pressed="true"] { filter: none; opacity: 1; }
.slip-vote:focus-visible { outline: 2px solid ${INK}; outline-offset: -2px; }
.slip-reasons { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin: 2px 0 6px; }
.slip-reasons-ask { width: 100%; font-size: 12px; color: var(--color-ink-muted); }
.slip-reason {
  min-height: 30px; padding: 3px 10px; border-radius: 999px; cursor: pointer;
  border: 1px solid rgba(0,0,0,.18); background: rgba(255,255,255,.45);
  font-size: 12px; color: ${SLIP_PAPER.ink};
}
.slip-reason:hover { background: rgba(255,255,255,.8); }
.slip-reason[aria-pressed="true"] { border-color: ${INK}; background: rgba(43,74,139,.12); color: ${INK}; font-weight: 600; }
.slip-reason:focus-visible { outline: 2px solid ${INK}; outline-offset: 1px; }
@media (pointer: coarse) { .slip-reason { min-height: 44px; } }
@media (prefers-reduced-motion: reduce) {
  .slip-dot.is-busy { animation: none; }
  .slip-card.is-turning { animation: slip-fade 120ms ease-out both; }
  @keyframes slip-fade { from { opacity: 0; } to { opacity: 1; } }
}
`;
