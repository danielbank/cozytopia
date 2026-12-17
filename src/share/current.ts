/**
 * The Snapshot of what's on screen now: the page registers where its room
 * comes from (the quick scene, or the program), and Share writes from here.
 */

import { boardStore } from "@/room/board/store";
import { localDate } from "@/room/board/countdown";
import { roughDayStore } from "@/room/board/roughDay";
import { vibeStore } from "@/room/vibe";
import { setlist } from "@/room/setlistBridge";
import { linkFor, writeRoomLink, writeSnapshot, type Snapshot } from "./snapshot";

export interface RoomSource {
  /** The quick scene on screen, unchanged; null for a live room or a changed scene. */
  scene: string | null;
  program: string;
}

let source: (() => RoomSource) | null = null;

export function setRoomSource(fn: (() => RoomSource) | null): void {
  source = fn;
}

const room = (): RoomSource => source?.() ?? { scene: null, program: "" };

/** The Room and Board on screen, as a Snapshot. */
export function currentSnapshot(now = new Date()): Snapshot {
  return writeSnapshot({
    ...room(),
    hand: vibeStore.getState().hand,
    stickies: boardStore.getState().stickies,
    roughDay: roughDayStore.getState().day,
    today: localDate(now),
    now: now.getTime(),
    liked: setlist.liked(),
  });
}

/** The room on screen and its own stickies (a Room link), never the rest of the Board. */
function currentRoomLink(): Snapshot {
  const board = boardStore.getState();
  return writeRoomLink({ ...room(), hand: vibeStore.getState().hand, stickies: board.stickies, roomKey: board.room });
}

/** This page's address, without any fragment. */
const here = () => `${location.origin}${location.pathname}`;

export const roomLinkNow = () => linkFor(here(), currentRoomLink());
