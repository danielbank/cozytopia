/**
 * "Plan again" from the Board (the Weekly reset's foot line): the page that
 * hosts the Planning pad registers how to open it over the room. With nothing
 * registered, the Board doesn't offer it.
 */

import { create } from "zustand";

const usePlanAgain = create<{ open: (() => void) | null }>(() => ({ open: null }));

export function setPlanAgainHandler(fn: (() => void) | null): void {
  usePlanAgain.setState({ open: fn });
}

/** How to open the Planning pad over the room, or null where there's none. */
export const usePlanAgainHandler = () => usePlanAgain((s) => s.open);
