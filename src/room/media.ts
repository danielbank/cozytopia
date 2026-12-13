"use client";

import { useEffect, useState } from "react";

/** Phones: under the `md` breakpoint (the layout split; touch behaviour keys on `pointer: coarse` instead). */
export const PHONE = "(max-width: 767px)";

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
