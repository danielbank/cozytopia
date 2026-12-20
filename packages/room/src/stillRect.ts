/**
 * Where the Still is drawn on screen (CSS pixels), so page chrome can point
 * at a spot in the room (a lamp) and line masks up with it. The Room canvas
 * publishes it each frame; null while no room is showing. It stays the same
 * object while the frame doesn't move, so React can subscribe to it.
 */

import { useSyncExternalStore } from "react";

export interface StillRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

let shown: StillRect | null = null;
const listeners = new Set<() => void>();

export function setStillRect(r: StillRect | null): void {
  const same = r && shown ? r.x === shown.x && r.y === shown.y && r.w === shown.w && r.h === shown.h : r === shown;
  if (same) return;
  shown = r ? { x: r.x, y: r.y, w: r.w, h: r.h } : null;
  for (const l of listeners) l();
}

export function stillRect(): StillRect | null {
  return shown;
}

/** Hear when the Still's frame moves. */
export function onStillRect(l: () => void): () => void {
  return subscribe(l);
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** The Still's frame, re-rendering when it moves (a rotation, the chrome changing). */
export function useStillRect(): StillRect | null {
  return useSyncExternalStore(subscribe, stillRect, () => null);
}

/**
 * CSS mask placement matching where the canvas drew the Still, so a mask in
 * the Still's shape lines up with it (cover, centred, before the first frame).
 */
export function stillMaskPlacement(r: StillRect | null = shown): {
  maskSize: string;
  WebkitMaskSize: string;
  maskPosition: string;
  WebkitMaskPosition: string;
} {
  const size = r ? `${r.w}px ${r.h}px` : "cover";
  const position = r ? `${r.x}px ${r.y}px` : "center";
  return { maskSize: size, WebkitMaskSize: size, maskPosition: position, WebkitMaskPosition: position };
}

/** A spot in the room to keep stickies off (a cup, a lamp): its centre and size on screen, in CSS pixels. */
export interface RoomSpot {
  x: number;
  y: number;
  w: number;
  h: number;
}

let spots: readonly RoomSpot[] = [];

export function setRoomSpots(s: readonly RoomSpot[]): void {
  spots = s;
}

export function roomSpots(): readonly RoomSpot[] {
  return spots;
}
