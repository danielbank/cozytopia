import { create } from "zustand";

/**
 * Room state written by the generated program's components (Scene, Rain,
 * Snow, Lamp) and read by the Room canvas. Components are thin adapters over
 * this store; the canvas never talks to OpenUI directly.
 */

import type { PaintedSky } from "./sky";
import type { LampMark } from "./throw";

/** A lit Lamp: its mark on the Still, with the Bulb and level it has now. */
export interface LampState extends LampMark {
  /** 0–1 brightness. */
  level: number;
}

export interface SteamState {
  /** Position as a fraction of the Still (0–1). */
  x: number;
  y: number;
  /** 0–1 how much it steams. */
  level: number;
}

export interface SceneState {
  still: string;
  /** B/W window mask the size of the Still; white = glass. Not needed with `view`. */
  mask: string | null;
  /**
   * Two-layer rooms: `still` is the room PNG with transparent glass and `view`
   * is what's outside. Weather falls between them; the room's transparency is
   * the mask.
   */
  view?: string | null;
  /** Lamps marked on the Still, by name (fractions of its size). */
  marks: Record<string, LampMark>;
  /** Props marked on the Still, by name: a cup that can steam. */
  props?: Record<string, { x: number; y: number; kind: "steam" }>;
  /**
   * Where rain beads on the glass, when that's less than the whole window
   * mask (a room with open-air panes): a B/W mask like `mask`. Absent: the
   * window mask.
   */
  dropMask?: string | null;
  /** The Sky cut to the glass, a B/W mask (white = open sky). Absent: no stars or Veil. */
  skyMask?: string | null;
  /** What the Still's own image already shows in its Sky. */
  paintedSky?: PaintedSky;
  /** How many stars its clear night sky shows, 0–1. */
  stars?: number;
}

export interface RoomState {
  scene: SceneState | null;
  /** 0–24, drives the time-of-day tint. */
  hour: number;
  rain: number;
  snow: number;
  /** How much of the sky is covered, 0–1, rain and snow's own cloud included. */
  cloud: number;
  wind: number;
  grain: number;
  vignette: number;
  lamps: Record<string, LampState>;
  /** Steaming props, by name. */
  steam: Record<string, SteamState>;
  /** Where the room is panned to on a narrow screen (see `HandSettings.look`); null frames it by itself. */
  look: number | null;
  setScene: (s: SceneState | null) => void;
  set: (patch: Partial<Pick<RoomState, "hour" | "rain" | "snow" | "cloud" | "wind" | "grain" | "vignette">>) => void;
  setLamp: (name: string, lamp: LampState | null) => void;
  reset: () => void;
}

const EMPTY = { scene: null, hour: 12, rain: 0, snow: 0, cloud: 0, wind: 0.2, grain: 0.3, vignette: 0.5, lamps: {}, steam: {}, look: null };

export const useRoomStore = create<RoomState>((set) => ({
  ...EMPTY,
  setScene: (scene) => set({ scene }),
  set: (patch) => set(patch),
  setLamp: (name, lamp) =>
    set((s) => {
      const lamps = { ...s.lamps };
      if (lamp) lamps[name] = lamp;
      else delete lamps[name];
      return { lamps };
    }),
  reset: () => set(EMPTY),
}));

// Dev-only: lets a browser console (or a test harness) drive the room.
if (typeof window !== "undefined" && process.env.NODE_ENV !== "production") {
  (window as unknown as { __cozyRoom?: typeof useRoomStore }).__cozyRoom = useRoomStore;
}
