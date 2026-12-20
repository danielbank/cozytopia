/**
 * The Snapshot of what's on screen now: the page registers where its room
 * comes from (the quick scene, or the program), and Share writes from here.
 */

import { boardStore } from "../board/store";
import { localDate } from "../board/countdown";
import { roughDayStore } from "../board/roughDay";
import { vibeStore } from "../vibe";
import { setlist } from "../setlistBridge";
import { cardChoices, linkFor, writeRoomLink, writeSnapshot, type Snapshot } from "./snapshot";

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
    look: vibeStore.getState().look,
    stickies: boardStore.getState().stickies,
    roughDay: roughDayStore.getState().day,
    today: localDate(now),
    now: now.getTime(),
    liked: setlist.liked(),
  });
}

/** The room on screen and the stickies chosen for it (by default its own), never the rest of the Board. */
function currentRoomLink(chosen?: readonly string[]): Snapshot {
  const board = boardStore.getState();
  return writeRoomLink({
    ...room(),
    hand: vibeStore.getState().hand,
    look: vibeStore.getState().look,
    stickies: board.stickies,
    roomKey: board.room,
    chosen,
  });
}

/** This page's address, without any fragment. */
const here = () => `${location.origin}${location.pathname}`;

/** A Room link for the room on screen, carrying the stickies whose ids are `chosen` (by default the Room's own). */
export const roomLinkNow = (chosen?: readonly string[]) => linkFor(here(), currentRoomLink(chosen));

/** The stickies Share offers to send with a card, the Room's own ticked. */
export function cardChoicesNow() {
  const board = boardStore.getState();
  return cardChoices(board.stickies, board.room);
}
