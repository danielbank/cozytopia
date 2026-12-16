"use client";

/**
 * The Veil: while a Generated Still is painted, the room's canvas (the bundled
 * placeholder, or the painted room a look change repaints) shows blurred and
 * dimmed behind a card with the Scene words and a breathing stage line.
 * Weather, lamps, music, the Board and the chrome stay live above it.
 *
 * When the painted room is ready, the veiled frame crossfades to it and the
 * veil clears. When it can't be painted, the veil clears onto the fallback and
 * a toast says so, with Paint again where it can help.
 */

import { useEffect, useState } from "react";
import { create } from "zustand";
import { dismissPaintToast, endVeil, paintAgain, paintStage, usePaintStore, type PaintToast } from "./painting";
import { TOAST, TOAST_ACTION, TOAST_BOTTOM } from "./toast";

const VEIL = "blur(18px) saturate(0.55) brightness(0.62)";
/** The veiled frame's crossfade to the painted room, then the veil's clearing. */
const SWAP_MS = 900;
const CLEAR_MS = 2400;

const reducedMotion = () => typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;
const roomCanvas = () => (typeof document === "undefined" ? null : document.querySelector<HTMLCanvasElement>("canvas[data-room-canvas]"));

/** The veiled room's last frame, over the painted room while it crossfades away. */
const useOverlay = create<{ src: string | null; going: boolean }>(() => ({ src: null, going: false }));

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Put the painted room in under the Veil: the veiled frame crossfades to it,
 * then the Veil clears. With reduced motion, the room is simply there.
 */
export async function swapUnderVeil(apply: () => void, words: string): Promise<void> {
  if (reducedMotion()) {
    apply();
    endVeil(words);
    return;
  }
  let src: string | null = null;
  try {
    src = roomCanvas()?.toDataURL("image/jpeg", 0.9) ?? null;
  } catch {
    // A canvas that can't be read: no crossfade.
  }
  if (src) useOverlay.setState({ src, going: false });
  apply();
  // The canvas loads the decoded Still and draws it before the frame over it goes.
  await wait(350);
  useOverlay.setState({ going: true });
  await wait(SWAP_MS);
  useOverlay.setState({ src: null, going: false });
  endVeil(words);
}

function Card({ words, since }: { words: string; since: number }) {
  const [now, setNow] = useState(since);
  useEffect(() => {
    const t = setInterval(() => setNow(performance.now()), 500);
    return () => clearInterval(t);
  }, []);
  const { stage, retry } = paintStage((now - since) / 1000);
  return (
    <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center" role="status" aria-live="polite">
      <div className="max-w-sm px-6 text-center text-amber-50">
        <div className="text-xs uppercase tracking-[.2em] text-amber-200/70">{retry ? "One more go" : "Painting"}</div>
        <div className="mt-2 font-script text-3xl leading-tight drop-shadow phone:text-2xl">{words}</div>
        <div className="paint-breathe mt-3 text-xs text-amber-100/60">{stage}…</div>
      </div>
    </div>
  );
}

const TOAST_TEXT: Record<PaintToast["kind"], string> = {
  fallback: "Couldn't paint this room this time, so you're in the closest one we have.",
  refused: "That's not one we can paint, so you're in the closest room we have.",
  resting: "Painting is resting, back soon. Here's the closest room we have.",
};

/** After a look change that didn't come back, the room stays as it was. */
const CHANGE_TEXT: Record<PaintToast["kind"], string> = {
  fallback: "Couldn't paint that change this time, so the room stays as it was.",
  refused: "That's not a change we can paint, so the room stays as it was.",
  resting: "Painting is resting, back soon. The room stays as it was.",
};

function Toast({ toast, resting }: { toast: PaintToast; resting: boolean }) {
  // Paint again helps after a fallback, while painting isn't resting.
  const again = toast.kind === "fallback" && !resting;
  return (
    <div className="pointer-events-none absolute inset-x-0 z-50 flex justify-center px-4" style={{ bottom: TOAST_BOTTOM }}>
      <div className={`${TOAST} flex items-center gap-3`} role="status">
        <span>{toast.again ? CHANGE_TEXT[toast.kind] : TOAST_TEXT[toast.kind]}</span>
        {again ? (
          <button className={TOAST_ACTION} onClick={() => paintAgain(toast)}>
            Paint again
          </button>
        ) : null}
        <button className="text-amber-100/50 hover:text-amber-100" onClick={dismissPaintToast} aria-label="Dismiss">
          ×
        </button>
      </div>
    </div>
  );
}

/** The Veil, its card, the crossfade and the toast, over the room. */
export function PaintVeil() {
  const veil = usePaintStore((s) => s.veil);
  const toast = usePaintStore((s) => s.toast);
  const resting = usePaintStore((s) => s.resting);
  const overlay = useOverlay();

  // The canvas itself is veiled, so everything above it stays sharp and usable.
  const on = veil !== null;
  useEffect(() => {
    const c = roomCanvas();
    if (!c) return;
    c.style.transition = reducedMotion() ? "none" : `filter ${on ? 600 : CLEAR_MS}ms ease`;
    c.style.filter = on ? VEIL : "";
  }, [on]);
  useEffect(
    () => () => {
      const c = roomCanvas();
      if (c) c.style.filter = "";
    },
    [],
  );

  // A toast goes after a while; the room carries on.
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(dismissPaintToast, 12_000);
    return () => clearTimeout(t);
  }, [toast]);

  return (
    <>
      <style>{`@keyframes paint-breathe { 0%,100% { opacity: .55 } 50% { opacity: 1 } } .paint-breathe { animation: paint-breathe 2.2s infinite } @media (prefers-reduced-motion: reduce) { .paint-breathe { animation: none } }`}</style>
      {overlay.src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={overlay.src}
          alt=""
          className="pointer-events-none absolute inset-0 h-full w-full"
          style={{ opacity: overlay.going ? 0 : 1, transition: `opacity ${SWAP_MS}ms ease-in-out`, filter: VEIL }}
        />
      ) : null}
      {veil && !overlay.src ? <Card key={veil.words} words={veil.words} since={veil.since} /> : null}
      {toast ? <Toast toast={toast} resting={resting} /> : null}
    </>
  );
}
