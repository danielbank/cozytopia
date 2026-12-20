"use client";

import { useEffect, useState, useSyncExternalStore } from "react";

/**
 * Phones, for layout: under the `md` width, or a short touch screen (a phone
 * held sideways is wide but not a desktop). Touch behaviour keys on
 * `pointer: coarse` instead. Tailwind's `phone:` variant (globals.css) matches it.
 */
/** The viewer asked for less motion. */
export const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

export const PHONE = "(max-width: 767px), (max-height: 499px) and (pointer: coarse)";

/** Whether a media query matches, kept current. False on the server and the first paint. */
export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const on = () => setMatches(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [query]);
  return matches;
}

const subscribeReduced = (cb: () => void) => {
  const m = window.matchMedia(REDUCED_MOTION_QUERY);
  m.addEventListener("change", cb);
  return () => m.removeEventListener("change", cb);
};

/** Whether the viewer asked for reduced motion, kept current. False on the server. */
export const useReducedMotion = () =>
  useSyncExternalStore(
    subscribeReduced,
    () => window.matchMedia(REDUCED_MOTION_QUERY).matches,
    () => false,
  );
