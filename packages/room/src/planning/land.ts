/**
 * Landing a System on the Board: the old stickies are folded in (the model
 * already moved what was open into the plan), so they make way, the model's
 * own notes onto the put-away pile; then the System's stickies land one by
 * one, placed by Zone; then one Undo puts the whole previous Board back. The
 * request slip stays put.
 */

import { createStore } from "zustand/vanilla";
import { placementAvoid } from "../board/delivery";
import { asOneMove } from "../board/trash";
import { boardStore } from "../board/store";
import { putAway, takeOff } from "../board/putAway";
import type { BoardSticky } from "../board/model";
import { putAwayOf } from "./putAway";
import { placeInZones, type Band, type Planned } from "./system";
import { chromeBand } from "../chromeBand";

const GAP_MS = 220;
/** How long the landed plan's Undo stays: long enough to look the new wall over first. */
const LANDED_UNDO_MS = 20_000;
let run = 0;

/**
 * A quiet wall: right after a plan lands, the room's request slip and the
 * band's suggestions hold back, so the plan is the one thing on screen, until
 * the student first touches or types.
 */
export const quietWall = createStore<{ on: boolean }>(() => ({ on: false }));

function quietUntilTouched(): void {
  quietWall.setState({ on: true });
  const wake = () => {
    quietWall.setState({ on: false });
    window.removeEventListener("pointerdown", wake, true);
    window.removeEventListener("keydown", wake, true);
  };
  window.addEventListener("pointerdown", wake, true);
  window.addEventListener("keydown", wake, true);
}

/** Stop a System still landing (its stickies stop arriving). */
export function stopLanding(): void {
  run++;
}

/**
 * Where a phone's fanned-out System fits: below the top bar and the pinned
 * notes (the bar wraps to two rows on a narrow phone), above the slip and the
 * Radio. Measured from the chrome marked `data-keep-clear`, in % of the height.
 */
function freeBand(vh: number): Band {
  const clear = chromeBand(vh, 8);
  const top = Math.max(9, (clear.top / vh) * 100),
    bottom = Math.min(92, (clear.bottom / vh) * 100);
  return { top, bottom: Math.max(bottom, top + 30) };
}

/**
 * `notice: false`: no "Your plan is up" notice with its own Undo (a setup
 * link's bar offers the Undo instead). `replaced`: what Recently deleted calls
 * the stickies this plan takes off the wall, all in one row.
 */
export function landSystem(
  planned: readonly Planned[],
  board = boardStore,
  { notice = true, replaced = "Replaced by your new plan" } = {},
): void {
  const mine = ++run;
  quietUntilTouched();
  const vw = window.innerWidth,
    vh = window.innerHeight;
  const placed = placeInZones(planned, vw, vh, { avoid: placementAvoid({ w: vw, h: vh }), band: freeBand(vh) });
  const before = board.getState().stickies;
  // The model's own notes gave the plan their to-dos; the notes go on the pile, not into the bin.
  const away = putAwayOf(before);
  putAway(away);
  asOneMove(replaced, () => board.setState({ stickies: before.filter((s) => s.kind === "vibe"), editing: null, notice: null }));
  placed.forEach((s: BoardSticky, i) => {
    setTimeout(
      () => {
        if (run !== mine) return;
        board.setState((b) => ({ stickies: [...b.stickies, s] }));
        board.getState().requestFit(s.id);
      },
      GAP_MS * (i + 1),
    );
  });
  if (!notice) return;
  setTimeout(
    () => {
      if (run !== mine) return;
      const old = before.filter((s) => s.kind !== "vibe").length;
      const n = away.length;
      const msg = n
        ? `Your plan is up. ${n === 1 ? "1 note is" : `${n} notes are`} put away: bring ${n === 1 ? "it" : "them"} back from Once a week.`
        : old
          ? "Your plan is up. Your old stickies are folded into it, and kept in Deleted."
          : "Your plan is up.";
      // A plan is a big change: its Undo stays a while (the old stickies also wait in Deleted).
      board.getState().notify(
        msg,
        old
          ? () => {
              run++;
              takeOff(away.map((s) => s.id));
              asOneMove("Your new plan, undone", () => board.setState({ stickies: before }));
            }
          : undefined,
        old ? LANDED_UNDO_MS : undefined,
      );
    },
    GAP_MS * (placed.length + 1),
  );
}
