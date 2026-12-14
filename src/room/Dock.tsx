"use client";

/**
 * A phone's two docks, each tucked away with a swipe toward its edge:
 *   - the bottom: the folded request slip, the Radio's suggestions and the
 *     Radio bar (a swipe down);
 *   - the top: the top bar and the notes pinned under it (a swipe up).
 * A tucked dock leaves a small tab at its edge; a tap, or a swipe back out,
 * brings it back. Both are open whenever a room opens, and a build starting
 * opens the bottom one, so you can watch the room come in. The music plays on
 * either way. Desktop has no docks.
 */

import { useEffect, useRef } from "react";
import { create } from "zustand";
import { PHONE, useMediaQuery } from "./media";
import { useRequest } from "./board/request";
import { useBoard } from "./board/store";

type Edge = "top" | "bottom";

const useDock = create<{ top: boolean; bottom: boolean; set: (edge: Edge, hidden: boolean) => void }>((set) => ({
  top: false,
  bottom: false,
  set: (edge, hidden) => set({ [edge]: hidden } as Record<Edge, boolean>),
}));

/** What each dock is made of. */
const PARTS: Record<Edge, string> = { bottom: ".request-slip, [data-radio]", top: "header[data-bar]" };

/** How far a finger must travel toward the edge (more than sideways) to tuck a dock away. */
const SWIPE_PX = 48;

/** Whether a swipe from `t` would scroll something in a dock (Fine-tune, the chord grid): that's scrolling, not tucking away. */
function inScroller(t: Element, dock: string): boolean {
  for (let el: Element | null = t; el && !el.matches(dock); el = el.parentElement) {
    const oy = getComputedStyle(el).overflowY;
    if ((oy === "auto" || oy === "scroll") && el.scrollHeight > el.clientHeight + 1) return true;
  }
  return false;
}

export function Dock() {
  const phone = useMediaQuery(PHONE);
  const top = useDock((d) => d.top && phone);
  const bottom = useDock((d) => d.bottom && phone);
  const set = useDock((d) => d.set);
  const building = useRequest((r) => r.status.kind === "building");
  const writing = useBoard((b) => b.editing !== null);

  // Open with every room, and the bottom whenever a build starts.
  useEffect(
    () => () => {
      set("top", false);
      set("bottom", false);
    },
    [set],
  );
  useEffect(() => {
    if (building) set("bottom", false);
  }, [building, set]);

  useEffect(() => {
    const root = document.documentElement;
    root.toggleAttribute("data-dock-hidden", bottom);
    root.toggleAttribute("data-top-hidden", top);
    return () => {
      root.removeAttribute("data-dock-hidden");
      root.removeAttribute("data-top-hidden");
    };
  }, [top, bottom]);

  // A swipe toward a dock's edge tucks it away; the tap it started isn't also a click.
  useEffect(() => {
    if (!phone) return;
    let start: { x: number; y: number; id: number; edge: Edge } | null = null;
    let swallow = false;
    const down = (e: PointerEvent) => {
      const t = e.target as Element | null;
      if (writing || !t || t.closest("input, textarea, select, [role=slider], dialog")) return;
      const edge: Edge | null = !bottom && t.closest(PARTS.bottom) ? "bottom" : !top && t.closest(PARTS.top) ? "top" : null;
      if (!edge || inScroller(t, PARTS[edge])) return;
      start = { x: e.clientX, y: e.clientY, id: e.pointerId, edge };
    };
    const move = (e: PointerEvent) => {
      if (!start || e.pointerId !== start.id) return;
      const toward = (e.clientY - start.y) * (start.edge === "bottom" ? 1 : -1);
      if (toward > SWIPE_PX && toward > Math.abs(e.clientX - start.x) * 1.5) {
        set(start.edge, true);
        start = null;
        swallow = true;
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
  }, [phone, top, bottom, writing, set]);

  if (!phone) return null;
  return (
    <>
      <style>{DOCK_CSS}</style>
      {top ? <Tab edge="top" label="Show the top bar and the notes" onOpen={() => set("top", false)} /> : null}
      {bottom ? <Tab edge="bottom" label="Show the slip and the Radio" onOpen={() => set("bottom", false)} /> : null}
    </>
  );
}

/** A tucked dock's tab: a tap, or a swipe out from its edge, brings the dock back. */
function Tab({ edge, label, onOpen }: { edge: Edge; label: string; onOpen: () => void }) {
  /** Where the press began; only the handlers read it, so it never redraws the tab. */
  const from = useRef<number | null>(null);
  return (
    <button
      type="button"
      aria-label={label}
      className={`dock-tab is-${edge}`}
      onClick={onOpen}
      onPointerDown={(e) => {
        from.current = e.clientY;
      }}
      onPointerMove={(e) => {
        if (from.current !== null && (e.clientY - from.current) * (edge === "bottom" ? -1 : 1) > 24) {
          from.current = null;
          onOpen();
        }
      }}
      onPointerUp={() => {
        from.current = null;
      }}
      onPointerCancel={() => {
        from.current = null;
      }}
    >
      <span aria-hidden className="dock-grip" />
    </button>
  );
}

const DOCK_CSS = `
/* Tucked away: the slip and the Radio (with its suggestions) slide below the bottom edge,
   the top bar (with its pinned notes) above the top. */
.request-slip, [data-radio], header[data-bar] { transition: transform 280ms cubic-bezier(0.16, 1, 0.3, 1), opacity 200ms ease-out; }
:root[data-dock-hidden] { --radio-h: 0px !important; }
:root[data-dock-hidden] .request-slip { transform: translateY(calc(100% + 24px)); opacity: 0; pointer-events: none; }
:root[data-dock-hidden] [data-radio] { transform: translateY(110%); opacity: 0; pointer-events: none; }
:root[data-top-hidden] header[data-bar] { transform: translateY(calc(-100% - 140px)); opacity: 0; pointer-events: none; }
@media (prefers-reduced-motion: reduce) { .request-slip, [data-radio], header[data-bar] { transition: opacity 160ms ease-out; } }
@media ${PHONE} {
  /* A vertical swipe on a dock is ours (sideways still scrolls the suggestions); its scrolling parts still scroll. */
  .request-slip, [data-radio], header[data-bar] { touch-action: pan-x; }
  .request-slip .slip-back, [data-radio] .overflow-y-auto { touch-action: pan-y; }
  /* A grip on the Radio bar says it can be swiped down. */
  [data-band] { position: relative; }
  [data-band]::before {
    content: ""; position: absolute; top: 5px; left: 50%; width: 32px; height: 4px; margin-left: -16px;
    border-radius: 2px; background: rgba(254, 243, 199, .35); pointer-events: none;
  }
}
.dock-tab {
  position: fixed; left: 50%; z-index: 51; width: 88px; margin-left: -44px;
  display: grid; place-items: center; border: 0;
  background: rgba(28, 25, 23, .85); backdrop-filter: blur(8px); touch-action: none;
}
.dock-tab.is-bottom {
  bottom: 0; height: calc(28px + env(safe-area-inset-bottom, 0px)); padding-bottom: env(safe-area-inset-bottom, 0px);
  border-radius: 14px 14px 0 0; box-shadow: 0 -2px 10px rgba(0,0,0,.25);
}
.dock-tab.is-top {
  top: 0; height: calc(28px + env(safe-area-inset-top, 0px)); padding-top: env(safe-area-inset-top, 0px);
  border-radius: 0 0 14px 14px; box-shadow: 0 2px 10px rgba(0,0,0,.25);
}
.dock-tab:focus-visible { outline: 2px solid #fcd34d; outline-offset: 2px; }
.dock-grip { width: 32px; height: 4px; border-radius: 2px; background: rgba(254, 243, 199, .7); }
`;
