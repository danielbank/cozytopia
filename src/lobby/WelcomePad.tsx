"use client";

/**
 * The Welcome pad: the entry page as a pad of sticky notes over a blurred,
 * quiet room. Each sticky is one section with its own buttons; as you scroll,
 * the top one curls up from its bottom-right corner and comes away, showing
 * the next. Scrolling back sticks it down again. The last sticky never peels,
 * so the pad always ends on something to do. With reduced motion a sticky
 * lifts and fades instead.
 *
 * The notes look like the Board's stickies but aren't on any Board: nothing
 * here is saved, dragged or deleted. A sticky that isn't on top (or has
 * peeled) is inert, so Tab only ever reaches the one you can see.
 */

import { useCallback, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { Paper, STICKY_CSS } from "@/room/Sticky";
import { PAPER, tiltFor, type PaperColor } from "@/room/paper";
import { clipPath, flapPart, foldAt, keptPart, peelAmount } from "@/room/peel";
import { peelTo, REDUCED_MOTION_QUERY } from "@/room/peelTo";

export interface PadSticky {
  id: string;
  color: PaperColor;
  label: string;
  /** What the sticky before this one calls it on its "next" button ("Asia", "how it's built"). */
  name: string;
  body: ReactNode;
}

/** Kept clear above the sheet for the button over it, and below it for "scroll to peel". */
const ABOVE = 104;
const BELOW = 56;

/**
 * The sheet's size: portrait, as big as fits, at most 420 wide. A phone (narrower
 * than that) gets a taller sheet so the welcome fits without scrolling, and on a
 * short phone it sits a little low (`shift`) to use the space under the button
 * above it (whose sparks may clip at the top). Its own scroll is the last resort.
 */
function usePadSize() {
  const [size, setSize] = useState({ w: 400, h: 460, shift: 0 });
  useEffect(() => {
    const measure = () => {
      const w = Math.round(Math.min(420, window.innerWidth - 32));
      const vh = window.innerHeight;
      if (w >= 420) return setSize({ w, h: Math.round(Math.min(w * 1.18, vh * 0.8)), shift: 0 });
      const h = Math.round(Math.min(w * 1.55, vh - ABOVE - BELOW));
      setSize({ w, h, shift: Math.max(0, Math.round(ABOVE - (vh - h) / 2)) });
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);
  return size;
}

/** How many viewport heights the page has scrolled. */
function useScrollPages() {
  const [pages, setPages] = useState(0);
  useEffect(() => {
    const on = () => setPages(window.scrollY / window.innerHeight);
    on();
    window.addEventListener("scroll", on, { passive: true });
    window.addEventListener("resize", on);
    return () => {
      window.removeEventListener("scroll", on);
      window.removeEventListener("resize", on);
    };
  }, []);
  return pages;
}

const subscribeReduced = (cb: () => void) => {
  const m = window.matchMedia(REDUCED_MOTION_QUERY);
  m.addEventListener("change", cb);
  return () => m.removeEventListener("change", cb);
};
const useReducedMotion = () =>
  useSyncExternalStore(subscribeReduced, () => window.matchMedia(REDUCED_MOTION_QUERY).matches, () => false);

/** `above`: shown centred over the pad (the upvote button while voting is open); it stays put as the stickies peel. */
export function WelcomePad({ stickies, still, above }: { stickies: PadSticky[]; still: string; above?: ReactNode }) {
  const size = usePadSize();
  const pages = useScrollPages();
  const reduced = useReducedMotion();
  const n = stickies.length;
  /** The sticky you're looking at: the first that hasn't peeled past halfway. */
  const top = Math.max(0, stickies.findIndex((_, i) => peelAmount(pages, i, n) < 0.5));

  // The pad always opens at its first sticky (also when you come back from a room).
  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  // Focus goes with you to the next sticky (the one you pressed "next" on goes inert).
  const next = useCallback(() => {
    const to = stickies[top + 1];
    if (to) peelTo(top + 1, to.id);
  }, [top, stickies]);

  return (
    <main style={{ height: `${n * 100}vh` }} className="relative bg-[#120e0b]">
      <style>{STICKY_CSS}</style>
      <div className="sticky top-0 flex h-screen w-full items-center justify-center overflow-hidden">
        <div
          aria-hidden
          className="absolute inset-[-24px] bg-cover bg-center"
          style={{ backgroundImage: `url(${still})`, filter: "blur(7px) brightness(.42) saturate(.9)" }}
        />
        <div className="relative" style={{ width: size.w, height: size.h, top: size.shift }}>
          {above ? <div className="absolute bottom-full left-1/2 z-20 mb-6 -translate-x-1/2">{above}</div> : null}
          {/* Bottom-up, so the top sticky paints last. */}
          {stickies
            .map((s, i) => ({ s, i }))
            .reverse()
            .map(({ s, i }) => (
              <Sheet
                key={s.id}
                sticky={s}
                t={peelAmount(pages, i, n)}
                reduced={reduced}
                w={size.w}
                h={size.h}
                depth={Math.max(0, i - top)}
                active={i === top}
                onNext={i < n - 1 ? next : undefined}
                nextName={stickies[i + 1]?.name}
              />
            ))}
        </div>
        {pages < 0.05 ? (
          <p aria-hidden className="pointer-events-none absolute bottom-5 left-1/2 -translate-x-1/2 text-xs text-amber-100/60 motion-safe:animate-pulse">
            scroll to peel ↓
          </p>
        ) : null}
      </div>
    </main>
  );
}

function Sheet({
  sticky,
  t,
  reduced,
  w,
  h,
  depth,
  active,
  onNext,
  nextName,
}: {
  sticky: PadSticky;
  t: number;
  reduced: boolean;
  w: number;
  h: number;
  depth: number;
  active: boolean;
  onNext?: () => void;
  nextName?: string;
}) {
  // The pad underneath shows as a few offset, tilted edges.
  const tilt = tiltFor(sticky.id) * (depth === 0 ? 0.4 : 0.8);
  const base = `translate(${Math.min(depth, 3) * 3}px, ${Math.min(depth, 3) * 4}px) rotate(${tilt}deg)`;
  const live = active && t < 0.5;
  let transform = base;
  let opacity = 1;
  let clip: string | undefined;
  let flap: ReactNode = null;

  if (t > 0 && reduced) {
    transform = `${base} translateY(${-t * 36}px)`;
    opacity = 1 - t;
  } else if (t > 0) {
    const c = foldAt(t, w, h);
    clip = clipPath(keptPart(w, h, c));
    // The flap's box is three sheets wide, so the folded corner can reach past the sheet's own edges.
    const L = 3 * Math.max(w, h);
    const ox = (L - w) / 2;
    const oy = (L - h) / 2;
    const at = ((c + ox + oy) / (2 * L)) * 100; // the fold line along a 135° gradient over the box
    const paper = (PAPER[sticky.color] ?? PAPER.butter).bg;
    flap = (
      <div
        aria-hidden
        className="pointer-events-none absolute"
        style={{
          left: -ox,
          top: -oy,
          width: L,
          height: L,
          clipPath: clipPath(flapPart(w, h, c), ox, oy),
          // Light on the back of the paper, shading into the crease.
          background: `linear-gradient(135deg, ${paper} 0%, #fffdf3 ${Math.max(0, at - 18)}%, ${paper} ${Math.max(0, at - 6)}%, rgba(0,0,0,.18) ${at}%), ${paper}`,
          filter: "drop-shadow(-4px -4px 6px rgba(0,0,0,.28))",
        }}
      />
    );
    transform = `${base} translateY(${-t * 8}px)`;
    opacity = t > 0.9 ? (1 - t) * 10 : 1;
  }

  return (
    <div
      className="absolute inset-0"
      style={{
        transform,
        opacity,
        visibility: t >= 0.99 ? "hidden" : "visible",
        transformOrigin: "50% 0%",
        filter: depth > 0 ? `brightness(${1 - Math.min(depth, 3) * 0.04})` : undefined,
        zIndex: 10 - depth,
      }}
      aria-hidden={!live}
      inert={!live}
      data-pad-sticky={sticky.id}
    >
      <div style={{ clipPath: clip }}>
        <Paper color={sticky.color} label={sticky.label} width={w} minHeight={h}>
          <div className="flex flex-col overflow-hidden" style={{ height: h - 36 }}>
            {/* A phone's pad can hold more than fits: it scrolls, then the page carries on peeling. */}
            <div className="flex min-h-0 flex-1 flex-col phone:overflow-y-auto">{sticky.body}</div>
            {onNext ? (
              <div className="flex shrink-0 justify-end pt-2">
                <button
                  type="button"
                  onClick={onNext}
                  className="min-h-8 rounded px-2 pointer-coarse:min-h-11 text-xs font-semibold opacity-[.92] transition hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2b4a8b]"
                >
                  next{nextName ? `: ${nextName}` : ""} ↘
                </button>
              </div>
            ) : null}
          </div>
        </Paper>
      </div>
      {flap}
    </div>
  );
}
