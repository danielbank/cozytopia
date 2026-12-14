"use client";

/**
 * Keeps the screen on while the band plays or a timer runs, so a phone you're
 * studying by doesn't sleep (and take the music with it). Paused, with no timer
 * running, the screen may sleep as usual. Browsers drop the lock when the tab is
 * hidden; it's taken again when you come back. Where there's no Wake Lock API,
 * nothing happens.
 */

import { useEffect } from "react";
import { useBand } from "./RadioPanel";
import { useBoard } from "./board/store";

export function KeepAwake() {
  const band = useBand();
  const playing = !!band?.playing && !band.paused;
  const timing = useBoard((b) => b.stickies.some((s) => s.kind === "timer" && s.timer?.endsAt != null));
  useWakeLock(playing || timing);
  return null;
}

function useWakeLock(on: boolean) {
  useEffect(() => {
    if (!on || typeof navigator === "undefined" || !("wakeLock" in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let gone = false;
    const take = async () => {
      // The browser lets go of the lock on its own when the tab is hidden, so a released one is taken again.
      if (gone || (lock && !lock.released) || document.visibilityState !== "visible") return;
      try {
        const next = await navigator.wakeLock.request("screen");
        if (gone) return void next.release();
        lock = next;
      } catch {
        // Refused (battery saver, a policy): the screen just sleeps as usual.
      }
    };
    void take();
    const onShow = () => {
      if (document.visibilityState === "visible") void take();
    };
    document.addEventListener("visibilitychange", onShow);
    return () => {
      gone = true;
      document.removeEventListener("visibilitychange", onShow);
      void lock?.release();
    };
  }, [on]);
}
