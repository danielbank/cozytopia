/**
 * Board-wide actions from the back of the request slip: tidy the stickies,
 * or clear them all. Both can be undone from the notice.
 */

import type { StoreApi } from "zustand/vanilla";
import { tidyLayout, type Rect } from "./model";
import type { BoardState } from "./store";

/** Move every sticky but the slip to its own free spot, nearly straight. Undo puts them back. */
export function tidyBoard(board: StoreApi<BoardState>, boardW: number, boardH: number, avoid?: (r: Rect) => number): number {
  const before = board.getState().stickies;
  const layout = tidyLayout(before, boardW, boardH, avoid);
  const n = Object.keys(layout).length;
  if (!n) {
    board.getState().notify("There are no stickies to tidy.");
    return 0;
  }
  board.setState((b) => ({ stickies: b.stickies.map((s) => (layout[s.id] ? { ...s, ...layout[s.id] } : s)) }));
  board.getState().notify("Board tidied.", () => {
    const old = new Map(before.map((s) => [s.id, s]));
    board.setState((b) => ({
      stickies: b.stickies.map((s) => {
        const o = old.get(s.id);
        return o && layout[s.id] ? { ...s, x: o.x, y: o.y, rotation: o.rotation } : s;
      }),
    }));
  });
  return n;
}

/** Remove every sticky but the request slip (timers too), with one Undo. */
export function clearMyStickies(board: StoreApi<BoardState>): number {
  const ids = board
    .getState()
    .stickies.filter((s) => s.kind !== "vibe")
    .map((s) => s.id);
  if (!ids.length) {
    board.getState().notify("There are no stickies to clear.");
    return 0;
  }
  return board.getState().removeMany(ids, (n) => (n === 1 ? "1 sticky cleared." : `${n} stickies cleared.`)).length;
}
