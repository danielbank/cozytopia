"use client";

/**
 * The fiery upvote button above the Welcome pad, while Burn The Chat voting is
 * open: two layers of flame tongues rise off its top edge inside a breathing
 * glow, and a swarm of embers rises and drifts off it. The fire burns behind
 * the button's face, never on it. All of it burns hotter and faster as the
 * deadline nears. With reduced motion the fire holds still. Once voting
 * closes it's gone; the hello sticky's quiet "Hackathon Project" link takes over.
 *
 * It burns while it's on screen and someone is there: after a while with no
 * touch, scroll, key or pointer it rests on the frame it's at, and the next
 * one lights it again. (While anything on the lobby moves, the browser
 * redraws the whole page, its blurred backdrop included, every display frame:
 * a phone left open on the lobby would spend its battery on a button.)
 */

import { useEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import { ENTRY_URL, upvoteWords, type UpvoteStage } from "@cozytopia/room/upvote";
import { useVotingClock } from "@cozytopia/room/UpvoteNote";

/** How hot the fire burns at each stage: flame height and spread, and seconds per flicker. Even the calmest stage is a proper fire. */
const HEAT: Record<Exclude<UpvoteStage, "closed">, { heat: number; flicker: number }> = {
  open: { heat: 1, flicker: 1.25 },
  days: { heat: 1.1, flicker: 1.05 },
  hours: { heat: 1.25, flicker: 0.85 },
  final: { heat: 1.4, flicker: 0.6 },
};

/** A seeded scatter, so the embers sit in the same places on every render (and on the server). */
function scatter(i: number, salt: number): number {
  const x = Math.sin(i * 12.9898 + salt * 78.233) * 43758.5453;
  return x - Math.floor(x);
}

/** The embers: where each starts on the button (%), when, how big, how far it rises and drifts, and how fast. */
const EMBERS = Array.from({ length: 36 }, (_, i) => ({
  left: 4 + scatter(i, 1) * 92,
  delay: scatter(i, 2) * 2.4,
  size: 2.5 + scatter(i, 3) * 4,
  rise: 55 + scatter(i, 4) * 85,
  drift: (scatter(i, 5) - 0.5) * 44,
  speed: 1.3 + scatter(i, 6) * 1.4,
  /** Most leave from the top edge; some from lower down, as if the whole button is alight. */
  top: scatter(i, 7) < 0.7 ? 0 : 30 + scatter(i, 8) * 60,
}));

/** One flame tongue per stop: where along the edge (%), how wide (%), how tall (%), and its colour. */
const tongues = (stops: [number, number, number, string][]) =>
  stops.map(([at, w, h, c]) => `radial-gradient(${w}% ${h}% at ${at}% 100%, ${c} 0%, transparent 100%)`).join(",\n    ");

const FIRE_CSS = `
.fire-up {
  position: relative; isolation: isolate;
  display: inline-flex; align-items: center;
  padding: 11px 26px 11px 17px; border-radius: 999px;
  color: #fff; text-decoration: none; white-space: nowrap;
  transition: transform .35s cubic-bezier(.16, 1, .3, 1);
}
.fire-up:hover { transform: translateY(-2px) scale(1.04); }
.fire-up:active { transform: translateY(0) scale(.99); }
.fire-up:focus-visible { outline: 3px solid #fde68a; outline-offset: 5px; }
/* The button's face, on its own layer so the fire burns behind it, not on it. */
.fire-up-face {
  position: absolute; inset: 0; z-index: 0; border-radius: inherit; overflow: hidden;
  background:
    radial-gradient(120% 140% at 50% 120%, rgba(255,179,71,.75) 0%, rgba(255,179,71,0) 42%),
    linear-gradient(180deg, #ea580c 0%, #b93c0b 45%, #9a3412 100%);
  box-shadow:
    0 14px 34px -8px rgba(234, 88, 12, .75),
    0 4px 10px -2px rgba(0, 0, 0, .45),
    inset 0 1.5px 0 rgba(255, 214, 140, .6),
    inset 0 -2px 0 rgba(0, 0, 0, .22);
}
/* Heat moving across the face: a wide band slid across by transform (the compositor's work, no repaint each frame). */
.fire-up-face::after {
  content: ""; position: absolute; top: 0; bottom: 0; left: 0; width: 260%; pointer-events: none;
  background: linear-gradient(100deg, rgba(255,230,150,0) 30%, rgba(255,230,150,.2) 50%, rgba(255,230,150,0) 70%);
  mix-blend-mode: screen;
  animation: fire-up-sheen 2.6s linear infinite;
}
.fire-up-text { position: relative; z-index: 1; display: inline-flex; align-items: center; gap: 12px; }
/* The aura: heat glowing off the whole button, breathing. */
.fire-up-aura {
  position: absolute; inset: -18px -26px; z-index: -2; border-radius: 999px; pointer-events: none;
  background: radial-gradient(closest-side, rgba(255,120,20,.55), rgba(255,80,0,.22) 60%, rgba(255,60,0,0));
  filter: blur(10px);
  animation: fire-up-breathe calc(var(--flicker) * 2.2) ease-in-out infinite alternate;
}
/* The flames: an orange outer layer and a hotter yellow core, flickering out of step, rising from behind the face. */
.fire-up-flame {
  position: absolute; left: 1%; right: 1%; bottom: 45%; z-index: -1;
  pointer-events: none; transform-origin: 50% 100%;
}
.fire-up-flame.outer {
  height: calc(84px * var(--heat)); filter: blur(4px);
  background:
    ${tongues([
      [6, 9, 70, "#ff7a1a"],
      [18, 10, 100, "#ff5a00"],
      [30, 9, 80, "#ff8c1a"],
      [43, 11, 100, "#ff4d00"],
      [56, 9, 85, "#ff7a1a"],
      [69, 11, 98, "#ff5a00"],
      [82, 9, 78, "#ff8c1a"],
      [94, 9, 90, "#ff4d00"],
    ])};
  animation: fire-up-flicker var(--flicker) ease-in-out infinite alternate;
}
.fire-up-flame.core {
  height: calc(52px * var(--heat)); filter: blur(3px);
  background:
    ${tongues([
      [12, 6, 80, "#ffe08a"],
      [26, 7, 100, "#fff1b8"],
      [40, 6, 85, "#ffd166"],
      [53, 7, 100, "#fff1b8"],
      [66, 6, 88, "#ffe08a"],
      [79, 7, 95, "#fff1b8"],
      [91, 6, 80, "#ffd166"],
    ])};
  animation: fire-up-flicker-core calc(var(--flicker) * .7) ease-in-out infinite alternate;
}
.fire-up-ember {
  /* Behind the face, so a spark never crosses the words; it shows once it rises past the edge. */
  position: absolute; z-index: -1; border-radius: 50%; pointer-events: none; opacity: 0;
  width: var(--size); height: var(--size);
  background: radial-gradient(circle, #fff6d0 0%, #ffd27a 45%, #ff8a1f 100%);
  box-shadow: 0 0 calc(var(--size) * 2) calc(var(--size) * .4) rgba(255, 140, 30, .85);
  animation: fire-up-ember calc(var(--flicker) * var(--speed)) cubic-bezier(.2, .6, .4, 1) infinite;
}
@keyframes fire-up-flicker {
  0%   { transform: scale(1, .82) translateX(-3px) skewX(2deg); opacity: .85; }
  30%  { transform: scale(1.02, 1.08) translateX(2px) skewX(-3deg); opacity: 1; }
  60%  { transform: scale(.98, .92) translateX(3px) skewX(2deg); opacity: .9; }
  100% { transform: scale(1.03, 1.16) translateX(-2px) skewX(-2deg); opacity: 1; }
}
@keyframes fire-up-flicker-core {
  0%   { transform: scale(1, .78) translateX(2px); }
  50%  { transform: scale(1.04, 1.12) translateX(-2px); }
  100% { transform: scale(.97, .95) translateX(1px); }
}
@keyframes fire-up-breathe { from { opacity: .65; transform: scale(.97); } to { opacity: 1; transform: scale(1.05); } }
@keyframes fire-up-sheen { from { transform: translateX(-80%); } to { transform: translateX(80%); } }
@keyframes fire-up-ember {
  0%   { opacity: 0; transform: translate(0, 0) scale(1); }
  10%  { opacity: 1; }
  45%  { transform: translate(calc(var(--drift) * -.4), calc(var(--rise) * -.45 * var(--heat))) scale(.85); }
  100% { opacity: 0; transform: translate(var(--drift), calc(var(--rise) * -1 * var(--heat))) scale(.3); }
}
.fire-up.is-resting .fire-up-aura, .fire-up.is-resting .fire-up-flame, .fire-up.is-resting .fire-up-ember, .fire-up.is-resting .fire-up-face::after {
  animation-play-state: paused;
}
@media (prefers-reduced-motion: reduce) {
  .fire-up, .fire-up-face::after, .fire-up-aura, .fire-up-flame, .fire-up-flame.outer, .fire-up-flame.core { animation: none; transition: none; }
  .fire-up-ember { display: none; }
}
`;

function Flame() {
  return (
    <svg aria-hidden width="26" height="26" viewBox="0 0 24 24" className="shrink-0 drop-shadow-[0_1px_1px_rgba(0,0,0,.35)]">
      <path
        fill="#ffd166"
        d="M12.6 1.5c.6 3.6 4.9 5.7 4.9 11.2a5.5 5.5 0 0 1-11 0c0-2.6 1.3-4.4 2.6-5.5-.1 2.2.9 3.5 2.1 3.8-.4-3.6.1-6.6 1.4-9.5Z"
      />
      <path fill="#fff4d6" d="M12 12.2c1.6 1.4 3 2.7 3 4.6a3 3 0 0 1-6 0c0-1.2.6-2 1.4-2.7.1 1 .6 1.6 1.2 1.7-.2-1.3 0-2.5.4-3.6Z" />
    </svg>
  );
}

/** How long the fire burns after the last sign of someone there. */
const BURN_FOR_MS = 20_000;
const SIGNS = ["pointerdown", "pointermove", "keydown", "wheel", "scroll", "touchstart"] as const;

/** Whether the fire should burn: on screen, with someone there in the last BURN_FOR_MS. */
function useBurning(el: RefObject<HTMLElement | null>, shown: boolean): boolean {
  const [seen, setSeen] = useState(true);
  const [awake, setAwake] = useState(true);
  useEffect(() => {
    const node = el.current;
    if (!node || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver((entries) => setSeen(entries.at(-1)!.isIntersecting));
    io.observe(node);
    return () => io.disconnect();
  }, [el, shown]);
  useEffect(() => {
    let last = performance.now();
    let resting = false;
    let timer: ReturnType<typeof setTimeout>;
    const check = () => {
      const left = BURN_FOR_MS - (performance.now() - last);
      if (left > 0) timer = setTimeout(check, left);
      else {
        resting = true;
        setAwake(false);
      }
    };
    const sign = () => {
      last = performance.now();
      if (!resting) return;
      resting = false;
      setAwake(true);
      timer = setTimeout(check, BURN_FOR_MS);
    };
    timer = setTimeout(check, BURN_FOR_MS);
    for (const e of SIGNS) window.addEventListener(e, sign, { passive: true, capture: true });
    return () => {
      clearTimeout(timer);
      for (const e of SIGNS) window.removeEventListener(e, sign, { capture: true });
    };
  }, []);
  return seen && awake;
}

export function FireUpvote() {
  const now = useVotingClock();
  const link = useRef<HTMLAnchorElement>(null);
  // The button renders only once the clock is read (after hydration).
  const burning = useBurning(link, now !== null);
  if (now === null) return null;
  const w = upvoteWords(now);
  if (w.stage === "closed") return null;
  const { heat, flicker } = HEAT[w.stage];
  return (
    <>
      <style>{FIRE_CSS}</style>
      <a
        ref={link}
        href={ENTRY_URL}
        target="_blank"
        rel="noopener noreferrer"
        className={burning ? "fire-up" : "fire-up is-resting"}
        style={{ "--heat": heat, "--flicker": `${flicker}s` } as CSSProperties}
      >
        <span aria-hidden className="fire-up-aura" />
        <span aria-hidden className="fire-up-flame outer" />
        <span aria-hidden className="fire-up-flame core" />
        <span aria-hidden className="fire-up-face" />
        {EMBERS.map((e, i) => (
          <span
            key={i}
            aria-hidden
            className="fire-up-ember"
            style={
              {
                left: `${e.left}%`,
                top: `${e.top}%`,
                animationDelay: `${(e.delay * flicker).toFixed(2)}s`,
                "--size": `${e.size.toFixed(1)}px`,
                "--rise": `${e.rise.toFixed(0)}px`,
                "--drift": `${e.drift.toFixed(0)}px`,
                "--speed": e.speed.toFixed(2),
              } as CSSProperties
            }
          />
        ))}
        <span className="fire-up-text">
          <Flame />
          <span className="flex flex-col leading-tight">
            <span className="text-[17px] font-bold tracking-[-0.01em] [text-shadow:0_1px_1px_rgba(0,0,0,.3)]">{w.action}</span>
            <span className="text-[12px] font-medium tabular-nums text-amber-50">on Burn The Chat · {w.countdown}</span>
          </span>
        </span>
        <span className="sr-only"> (opens in a new tab)</span>
      </a>
    </>
  );
}
