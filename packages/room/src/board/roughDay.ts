/**
 * Rough day?: one switch, on Today, that puts Today, the Routines and the
 * Focus block into their low-day versions until local midnight. Only the day
 * it's on for is kept (so it's off tomorrow by itself); nothing records that a
 * rough day happened.
 */

import { createStore } from "zustand/vanilla";
import { useStore } from "zustand";
import { localDate } from "./countdown";
import { boardStore } from "./store";
import { makeTimer } from "./timer";

const KEY = "cozytopia.roughday.v1";
/** The low-day Focus block. */
const ROUGH_FOCUS_MINUTES = 10;

const read = (): string | null => {
  try {
    const v = localStorage.getItem(KEY);
    return v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
  } catch {
    return null;
  }
};

export const roughDayStore = createStore<{ day: string | null }>(() => ({ day: typeof window === "undefined" ? null : read() }));

/** Whether Rough day? is on today. */
export const isRoughDay = (day: string | null, today: string) => day !== null && day === today;

export function useRoughDay(today: string): boolean {
  return useStore(roughDayStore, (s) => isRoughDay(s.day, today));
}

/**
 * Switch it on (for today) or off. The Focus block's timer, if it isn't
 * running, offers ROUGH_FOCUS_MINUTES on a rough day and its usual length after.
 */
export function setRoughDay(on: boolean, now = new Date()): void {
  const day = on ? localDate(now) : null;
  roughDayStore.setState({ day });
  try {
    if (day) localStorage.setItem(KEY, day);
    else localStorage.removeItem(KEY);
  } catch {}
  boardStore.setState((b) => ({
    stickies: b.stickies.map((s) => {
      const t = s.timer;
      if (s.kind !== "timer" || s.plan?.part !== "focus" || !t || t.endsAt != null || t.leftMs != null || t.done || t.endedAt != null)
        return s;
      const minutes = on ? ROUGH_FOCUS_MINUTES : (s.plan.minutes ?? t.minutes);
      return minutes === t.minutes ? s : { ...s, timer: makeTimer(minutes) };
    }),
  }));
}
