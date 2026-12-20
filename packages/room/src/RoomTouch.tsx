"use client";

/**
 * The room's own switches: each Lamp the Still marks and each cup that can
 * steam is a button right where it's drawn. A click flips it (a lamp on or
 * off, a cup steaming or not) as a hand setting, the same change the back of
 * the request slip makes, so it's saved with the room and the slip agrees.
 *
 * The layer sits under the Board, so a sticky over a lamp always wins.
 */

import { useEffect, useMemo, useRef } from "react";
import { useRoomStore } from "./store";
import { onStillRect, stillRect, type StillRect } from "./stillRect";
import { vibeStore, useVibe } from "./vibe";
import { effectiveSettings, lampLabel, lampToggled, steamLevel, steamToggled } from "./vibeSettings";

/** A switch's size: a share of the Still's width, never below a touch target or above a lamp. */
const sizeFor = (r: StillRect) => Math.round(Math.min(110, Math.max(44, r.w * 0.055)));

interface Spot {
  key: string;
  x: number;
  y: number;
  label: string;
  on: boolean;
  flip: () => void;
}

export function RoomTouch() {
  const marks = useRoomStore((s) => s.scene?.marks);
  const props = useRoomStore((s) => s.scene?.props);
  const program = useVibe((s) => s.program);
  const hand = useVibe((s) => s.hand);
  const v = useMemo(() => effectiveSettings(program, hand), [program, hand]);
  const layer = useRef<HTMLDivElement>(null);

  const spots = useMemo<Spot[]>(() => {
    const lamps = Object.entries(marks ?? {}).map(([name, m]) => {
      const on = (v.lamps[name]?.level ?? 0) > 0.01;
      return {
        key: `lamp:${name}`,
        x: m.x,
        y: m.y,
        on,
        label: `Turn the ${lampLabel(name)} ${on ? "off" : "on"}`,
        flip: () => vibeStore.getState().setHand(lampToggled(v, name, m.bulb)),
      };
    });
    const cups = Object.entries(props ?? {})
      .filter(([, p]) => p.kind === "steam")
      .map(([name, m]) => {
        const on = steamLevel(v, name) > 0.01;
        return {
          key: `steam:${name}`,
          x: m.x,
          y: m.y,
          on,
          label: on ? `Stop the ${name} steaming` : `Let the ${name} steam`,
          flip: () => vibeStore.getState().setHand(steamToggled(v, name)),
        };
      });
    return [...lamps, ...cups];
  }, [marks, props, v]);

  // The Still moves with the window and the hand's pan: follow where the Room canvas draws it.
  useEffect(() => {
    let last = "";
    const place = () => {
      const r = stillRect();
      const el = layer.current;
      if (!el) return;
      const key = r ? `${r.x},${r.y},${r.w},${r.h}` : "";
      if (key === last) return;
      last = key;
      el.hidden = !r;
      if (!r) return;
      const d = sizeFor(r);
      for (const b of el.querySelectorAll<HTMLElement>("[data-x]")) {
        b.style.width = b.style.height = `${d}px`;
        b.style.left = `${r.x + Number(b.dataset.x) * r.w - d / 2}px`;
        b.style.top = `${r.y + Number(b.dataset.y) * r.h - d / 2}px`;
      }
    };
    place();
    return onStillRect(place);
    // New spots are placed on the next frame.
  }, [spots]);

  if (!spots.length) return null;
  return (
    <div ref={layer} className="room-touch pointer-events-none absolute inset-0 z-[25]" hidden>
      <style>{ROOM_TOUCH_CSS}</style>
      {spots.map((s) => (
        <button
          key={s.key}
          type="button"
          data-x={s.x}
          data-y={s.y}
          aria-label={s.label}
          title={s.label}
          aria-pressed={s.on}
          onClick={s.flip}
        />
      ))}
    </div>
  );
}

const ROOM_TOUCH_CSS = `
.room-touch button {
  position: absolute; pointer-events: auto; border-radius: 50%; cursor: pointer;
  background: transparent; -webkit-tap-highlight-color: transparent;
}
/* Hover: a soft aura of warm light around the thing, no edge to it (amber, so it shows on a pale wall too). */
.room-touch button::before {
  content: ""; position: absolute; inset: -30%; border-radius: 50%; pointer-events: none;
  background: radial-gradient(closest-side, rgba(255, 190, 100, .68), rgba(255, 204, 128, .32) 45%, rgba(255, 214, 150, 0));
  opacity: 0; transform: scale(.85); transition: opacity .35s cubic-bezier(.16, 1, .3, 1), transform .35s cubic-bezier(.16, 1, .3, 1);
}
.room-touch button:hover::before { opacity: 1; transform: none; }
.room-touch button:focus-visible { outline: 2px solid rgba(255, 246, 228, .95); outline-offset: 2px; box-shadow: 0 0 0 5px rgba(0, 0, 0, .35); }
@media (hover: none) { .room-touch button:hover::before { opacity: 0; } }
@media (prefers-reduced-motion: reduce) { .room-touch button::before { transform: none; transition: opacity .2s linear; } }
`;
