/**
 * Rooms you've left, so "Undo room change" can bring the last one back with
 * its settings, its request slip and (for live rooms) its delivered stickies.
 */

import type { HandSettings } from "./vibeSettings";

export interface RoomSnapshot {
  /** A live room re-renders whole; a saved (recorded) room replays. */
  kind: "live" | "saved";
  title: string;
  program: string;
  /** Live rooms: the generation and its delivery ledger, so nothing lands twice. */
  generation?: string;
  delivered?: string[];
  /** Saved rooms: the quick scene it was, so its stickies keep their ids. */
  scene?: string;
  /** Your hand settings at the time. */
  hand: HandSettings;
  /** What the request slip said, and the saved room's name if one was playing. */
  slipText: string;
  saved: string | null;
  /** When the room was left (ms). */
  leftAt: number;
}

/** How long "Undo room change" is offered after a new room arrives. */
export const UNDO_ROOM_MS = 2 * 60_000;

export function createRoomHistory(limit = 5) {
  let stack: RoomSnapshot[] = [];
  return {
    push(room: RoomSnapshot) {
      stack = [...stack, room].slice(-limit);
    },
    /** The room you left most recently, removed from the history. */
    take(): RoomSnapshot | null {
      const last = stack[stack.length - 1] ?? null;
      if (last) stack = stack.slice(0, -1);
      return last;
    },
    peek(): RoomSnapshot | null {
      return stack[stack.length - 1] ?? null;
    },
    get size() {
      return stack.length;
    },
  };
}

export type RoomHistory = ReturnType<typeof createRoomHistory>;

/** Whether to offer Undo: there's a room to go back to and the new one is recent. */
export function canUndoRoom(previous: RoomSnapshot | null, builtAt: number | null, now: number): boolean {
  return !!previous && builtAt !== null && now - builtAt <= UNDO_ROOM_MS;
}
