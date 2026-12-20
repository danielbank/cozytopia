/**
 * The request slip's link to the page: what sending does, and the state of
 * the room build it started. The page registers the sender and reports the
 * build; the slip shows it.
 */

import { create } from "zustand";
import { isSpanId, type FeedbackLabel } from "../feedback";

export type RequestStatus =
  { kind: "idle" } | { kind: "building" } | { kind: "built"; at: number } | { kind: "error"; message: string; prompt: string };

interface RequestState {
  status: RequestStatus;
  /** The saved room playing now (a recorded scene), or null for your own request. */
  saved: string | null;
  setStatus: (status: RequestStatus) => void;
  setSaved: (title: string | null) => void;
  /** The room you could go back to ("Undo room change"), while it's offered. */
  undoRoom: { title: string } | null;
  setUndoRoom: (room: { title: string } | null) => void;
  /** The request the student's AI sent through the in-page API: the slip labels it while it still reads that. */
  fromAi: string | null;
  /**
   * The latest reply, while the student can rate it: its trace span, and
   * their 👎 (with a reason) or null. Null when the reply named no span
   * (tracing off, their own key), a scene played, or a new request started.
   */
  reply: { span: string; vote: FeedbackLabel | null } | null;
  setReply: (span: string | null) => void;
}

export const useRequest = create<RequestState>((set) => ({
  status: { kind: "idle" },
  saved: null,
  setStatus: (status) => set({ status }),
  setSaved: (saved) => set({ saved }),
  undoRoom: null,
  setUndoRoom: (undoRoom) => set({ undoRoom }),
  fromAi: null,
  reply: null,
  setReply: (span) => set({ reply: isSpanId(span) ? { span, vote: null } : null }),
}));

// --- The 👎 ---

let pending: { span: string; label: FeedbackLabel } | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
/** The label each span last sent: a "taken back" for a vote never sent stays home. */
const sent = new Map<string, FeedbackLabel>();

/** How long the slip waits after the last tap before sending, so trying a few reasons sends one. */
const SETTLE_MS = 1200;

/** Sends a vote that's waiting now (a new request, or the page closing). */
export function flushFeedback(): void {
  if (timer) clearTimeout(timer);
  timer = null;
  const p = pending;
  pending = null;
  if (!p || sent.get(p.span) === p.label) return;
  if (p.label === "taken-back" && !sent.has(p.span)) return;
  sent.set(p.span, p.label);
  // keepalive: it still goes if the tab is closing.
  void fetch("/api/feedback", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(p),
    keepalive: true,
  }).catch(() => {});
}

/**
 * The student's 👎 on the latest reply: "down" (no reason), a reason, or null
 * to take it back. It shows at once and is sent once they've stopped changing it.
 */
export function voteOnReply(vote: FeedbackLabel | null): void {
  const reply = useRequest.getState().reply;
  if (!reply) return;
  useRequest.setState({ reply: { ...reply, vote } });
  if (pending && pending.span !== reply.span) flushFeedback();
  pending = { span: reply.span, label: vote ?? "taken-back" };
  if (timer) clearTimeout(timer);
  timer = setTimeout(flushFeedback, SETTLE_MS);
}

if (typeof window !== "undefined") window.addEventListener("pagehide", flushFeedback);

let undoHandler: (() => void) | null = null;

/** The page's handler for "Undo room change". */
export function setUndoRoomHandler(fn: (() => void) | null): void {
  undoHandler = fn;
}

export function undoRoomChange(): void {
  if (useRequest.getState().status.kind === "building") return;
  undoHandler?.();
}

let sender: ((text: string) => void) | null = null;

/** The page's handler for a sent request (Enter or the Send stamp). */
export function setRequestSender(fn: ((text: string) => void) | null): void {
  sender = fn;
}

/** Send a request, unless a room is still being built. Returns whether it went. `fromAi`: the in-page API sent it, not the student. */
export function sendRequest(text: string, { fromAi = false } = {}): boolean {
  const t = text.trim();
  if (!t || !sender || useRequest.getState().status.kind === "building") return false;
  useRequest.setState({ fromAi: fromAi ? t : null });
  sender(t);
  return true;
}

/**
 * The slip's draft after the saved request changes from `previous` to `next`
 * underneath it: an unsent draft survives (your writing is never thrown
 * away); a draft that matched either request is dropped.
 */
export function keepDraft(draft: string | null, previous: string, next: string): string | null {
  if (draft === null) return null;
  const d = draft.trim();
  return d !== previous.trim() && d !== next.trim() ? draft : null;
}
