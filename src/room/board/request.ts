/**
 * The request slip's link to the page: what sending does, and the state of
 * the room build it started. The page registers the sender and reports the
 * build; the slip shows it.
 */

import { create } from "zustand";

export type RequestStatus =
  | { kind: "idle" }
  | { kind: "building" }
  | { kind: "built"; at: number }
  | { kind: "error"; message: string; prompt: string };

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
}

export const useRequest = create<RequestState>((set) => ({
  status: { kind: "idle" },
  saved: null,
  setStatus: (status) => set({ status }),
  setSaved: (saved) => set({ saved }),
  undoRoom: null,
  setUndoRoom: (undoRoom) => set({ undoRoom }),
  fromAi: null,
}));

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
