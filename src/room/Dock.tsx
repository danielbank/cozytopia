"use client";

/**
 * The phone's dock: the folded request slip, the Radio's suggestions and the
 * Radio bar along the bottom of the screen. A swipe down on any of them tucks
 * all three below the bottom edge, leaving a small tab; a tap or a swipe up on
 * the tab brings them back. It's open whenever a room opens, and a build
 * starting opens it too, so you can watch the room come in. The music plays
 * on either way. Desktop has no dock.
 */

import { useEffect, useRef, useState } from "react";
import { create } from "zustand";
import { PHONE, useMediaQuery } from "./media";
import { useRequest } from "./board/request";
import { useBoard } from "./board/store";

const useDock = create<{ hidden: boolean; set: (hidden: boolean) => void }>((set) => ({ hidden: false, set: (hidden) => set({ hidden }) }));

/** How far down a finger must travel (more down than sideways) to tuck the dock away. */
const SWIPE_PX = 48;

/** Whether a swipe from `t` would scroll something in the dock (Fine-tune, the chord grid): that's scrolling, not tucking away. */
function inScroller(t: Element): boolean {
  for (let el: Element | null = t; el && !el.matches(".request-slip, [data-radio]"); el = el.parentElement) {
    const oy = getComputedStyle(el).overflowY;
    if ((oy === "auto" || oy === "scroll") && el.scrollHeight > el.clientHeight + 1) return true;
  }
  return false;
}

export function Dock() {
  const phone = useMediaQuery(PHONE);
  const hidden = useDock((d) => d.hidden && phone);
  const set = useDock((d) => d.set);
  const building = useRequest((r) => r.status.kind === "building");
  const writing = useBoard((b) => b.editing !== null);
  const tab = useRef<HTMLButtonElement>(null);

  // Open with every room, and whenever a build starts.
  useEffect(() => () => set(false), [set]);
  useEffect(() => {
    if (building) set(false);
  }, [building, set]);

  useEffect(() => {
    document.documentElement.toggleAttribute("data-dock-hidden", hidden);
    return () => document.documentElement.removeAttribute("data-dock-hidden");
  }, [hidden]);

  // A swipe down on the dock tucks it away; the tap it started isn't also a click.
  useEffect(() => {
    if (!phone || hidden) return;
    let start: { x: number; y: number; id: number } | null = null;
    let swallow = false;
    const down = (e: PointerEvent) => {
      const t = e.target as Element | null;
      if (writing || !t?.closest(".request-slip, [data-radio]") || t.closest("input, textarea, select, [role=slider]") || inScroller(t)) return;
      start = { x: e.clientX, y: e.clientY, id: e.pointerId };
    };
    const move = (e: PointerEvent) => {
      if (!start || e.pointerId !== start.id) return;
      const dy = e.clientY - start.y, dx = Math.abs(e.clientX - start.x);
      if (dy > SWIPE_PX && dy > dx * 1.5) {
        start = null;
        swallow = true;
        set(true);
      }
    };
    const up = () => {
      start = null;
    };
    const click = (e: MouseEvent) => {
      if (!swallow) return;
      swallow = false;
      e.preventDefault();
      e.stopPropagation();
    };
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("pointermove", move, true);
    document.addEventListener("pointerup", up, true);
    document.addEventListener("pointercancel", up, true);
    document.addEventListener("click", click, true);
    return () => {
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("pointermove", move, true);
      document.removeEventListener("pointerup", up, true);
      document.removeEventListener("pointercancel", up, true);
      document.removeEventListener("click", click, true);
    };
  }, [phone, hidden, writing, set]);

  // The tab: a tap, or a swipe up from it, brings the dock back.
  const [from, setFrom] = useState<number | null>(null);
  if (!phone) return null;
  return (
    <>
      <style>{DOCK_CSS}</style>
      {hidden ? (
        <button
          ref={tab}
          type="button"
          aria-label="Show the slip and the Radio"
          className="dock-tab"
          onClick={() => set(false)}
          onPointerDown={(e) => setFrom(e.clientY)}
          onPointerMove={(e) => {
            if (from !== null && from - e.clientY > 24) {
              setFrom(null);
              set(false);
            }
          }}
          onPointerUp={() => setFrom(null)}
          onPointerCancel={() => setFrom(null)}
        >
          <span aria-hidden className="dock-grip" />
        </button>
      ) : null}
    </>
  );
}

const DOCK_CSS = `
/* Tucked away: the slip and the Radio (with its suggestions) slide below the bottom edge. */
.request-slip, [data-radio] { transition: transform 280ms cubic-bezier(0.16, 1, 0.3, 1), opacity 200ms ease-out; }
:root[data-dock-hidden] { --radio-h: 0px !important; }
:root[data-dock-hidden] .request-slip { transform: translateY(calc(100% + 24px)); opacity: 0; pointer-events: none; }
:root[data-dock-hidden] [data-radio] { transform: translateY(110%); opacity: 0; pointer-events: none; }
@media (prefers-reduced-motion: reduce) { .request-slip, [data-radio] { transition: opacity 160ms ease-out; } }
/* A grip on the Radio bar says it can be swiped down. */
@media ${PHONE} {
  /* A vertical swipe on the dock is ours (sideways still scrolls the suggestions); its scrolling parts still scroll. */
  .request-slip, [data-radio] { touch-action: pan-x; }
  .request-slip .slip-back, [data-radio] .overflow-y-auto { touch-action: pan-y; }
  [data-band] { position: relative; }
  [data-band]::before {
    content: ""; position: absolute; top: 5px; left: 50%; width: 32px; height: 4px; margin-left: -16px;
    border-radius: 2px; background: rgba(254, 243, 199, .35); pointer-events: none;
  }
}
.dock-tab {
  position: fixed; left: 50%; bottom: 0; z-index: 46; width: 88px; height: calc(28px + env(safe-area-inset-bottom, 0px));
  margin-left: -44px; padding-bottom: env(safe-area-inset-bottom, 0px);
  display: grid; place-items: center; border: 0; border-radius: 14px 14px 0 0;
  background: rgba(28, 25, 23, .85); box-shadow: 0 -2px 10px rgba(0,0,0,.25); backdrop-filter: blur(8px); touch-action: none;
}
.dock-tab:focus-visible { outline: 2px solid #fcd34d; outline-offset: 2px; }
.dock-grip { width: 32px; height: 4px; border-radius: 2px; background: rgba(254, 243, 199, .7); }
`;
