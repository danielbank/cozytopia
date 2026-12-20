/**
 * The Vibe store: the one source of truth for how the room looks and sounds.
 *
 * Program components write the `program` layer as their statements arrive;
 * the back of the request slip writes the `hand` layer. The bridge pushes the
 * two combined (hand on top) to the Room canvas (via the room store) and to
 * the Track engine (via `patchVibe`), and keeps the hand layer saved on the
 * request slip's record in the Board.
 */

import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";
import type { Vibe } from "@cozytopia/music/engine";
import { swingRatio } from "@cozytopia/music/expression";
import { STANDARDS } from "@cozytopia/music/standards";
import { patchVibe } from "./audio";
import { boardStore } from "./board/store";
import { useRoomStore, type LampState, type SteamState } from "./store";
import type { LampMark } from "./throw";
import {
  EMPTY_ROOM,
  effectiveSettings,
  mergeHand,
  reconcileHand,
  sanitizeHand,
  steamLevel,
  type HandSettings,
  type RoomChange,
  type VibeSettings,
  cloudCover,
  sanitizeLook,
  type Look,
} from "./vibeSettings";

export interface VibeState {
  program: VibeSettings;
  hand: HandSettings;
  /** Where the room is panned to on a narrow screen (see `Look`): kept beside the hand settings, never in them. */
  look: Look;
  /** A program statement arrived (or changed): merge its settings in. */
  setProgram: (patch: HandSettings) => void;
  /** A Lamp statement went away. */
  removeProgramLamp: (name: string) => void;
  /** A Steam statement went away (or was only half-typed: "tea" before "teacup"). */
  removeProgramSteam: (name: string) => void;
  /** Back to an empty room (before a new program renders). Hand settings stay. */
  resetProgram: () => void;
  /** One hand change from the back of the slip. */
  setHand: (patch: HandSettings) => void;
  replaceHand: (hand: HandSettings) => void;
  setLook: (look: Look) => void;
  /** The room changed: a new room clears hand settings and the pan, a patch only the settings it names. */
  applyChange: (change: RoomChange) => void;
}

export function createVibeStore() {
  return createStore<VibeState>((set) => ({
    program: EMPTY_ROOM,
    hand: {},
    look: null,
    // Mid-stream a statement can carry half-written values (a level that isn't
    // there yet, "cra" before "crackle"): only real settings get through.
    setProgram: (patch) => set((s) => ({ program: effectiveSettings(s.program, sanitizeHand(patch, { streaming: true })) })),
    removeProgramLamp: (name) =>
      set((s) => {
        if (!(name in s.program.lamps)) return s;
        const lamps = { ...s.program.lamps };
        delete lamps[name];
        return { program: { ...s.program, lamps } };
      }),
    removeProgramSteam: (name) =>
      set((s) => {
        if (!(name in s.program.steam)) return s;
        const steam = { ...s.program.steam };
        delete steam[name];
        return { program: { ...s.program, steam } };
      }),
    resetProgram: () => set({ program: EMPTY_ROOM }),
    setHand: (patch) => set((s) => ({ hand: mergeHand(s.hand, sanitizeHand(patch)) })),
    replaceHand: (hand) => set({ hand }),
    setLook: (look) => set({ look }),
    applyChange: (change) => set((s) => ({ hand: reconcileHand(s.hand, change), ...(change.kind === "new-room" ? { look: null } : {}) })),
  }));
}

/** The app's one Vibe. */
export const vibeStore = createVibeStore();

export function useVibe<T>(selector: (s: VibeState) => T): T {
  return useStore(vibeStore, selector);
}

export const currentSettings = () => {
  const s = vibeStore.getState();
  return effectiveSettings(s.program, s.hand);
};

// --- The bridge -----------------------------------------------------------

/** Lit lamps the room can show: those the Still marks, at their positions. */
export function lampsFor(v: VibeSettings, marks: Record<string, LampMark> | undefined): Record<string, LampState> {
  const out: Record<string, LampState> = {};
  if (!marks) return out;
  for (const [name, l] of Object.entries(v.lamps)) {
    const m = marks[name];
    if (m && l.level > 0.01) out[name] = { ...m, bulb: l.bulb, level: l.level };
  }
  return out;
}

/**
 * Steaming props the room can show: every cup the Still marks, at its
 * position. Each steams by default; a Steam statement or the slip's hand
 * setting changes how much (0 stops it).
 */
export function steamFor(v: VibeSettings, props: Record<string, { x: number; y: number }> | undefined): Record<string, SteamState> {
  const out: Record<string, SteamState> = {};
  if (!props) return out;
  for (const [name, m] of Object.entries(props)) {
    const level = steamLevel(v, name);
    if (level > 0.01) out[name] = { x: m.x, y: m.y, level };
  }
  return out;
}

/** The engine's share of the settings. */
export function engineVibe(v: VibeSettings): Partial<Vibe> {
  const s = STANDARDS.find((x) => x.id === v.standard);
  return {
    // An empty room names no song: the band isn't asked to change.
    ...(v.standard ? { standard: v.standard } : {}),
    ...(s ? { mood: s.mood } : {}),
    bpm: v.bpm,
    warmth: v.warmth,
    density: v.density,
    colour: v.colour,
    leadVoice: v.leadVoice,
    bassSound: v.bassSound,
    parts: v.parts,
    mix: v.mix,
    beds: v.beds,
    stay: v.stay,
    swing: swingRatio(v.swing),
    swingStyle: v.swingStyle,
    bounce: v.bounce,
    laidBack: v.laidBack,
    intensity: v.intensity,
    steady: v.steady,
    focus: v.focus,
    leadTalk: v.leadTalk,
    leadRoam: v.leadRoam,
    room: v.room,
    wobble: v.wobble,
    keysTone: v.keysTone,
    kit: v.kit,
  };
}

let lastEngine: Record<string, string> | null = null;

function push(): void {
  const v = currentSettings();
  const room = useRoomStore.getState();
  room.set({ hour: v.hour, rain: v.rain, snow: v.snow, cloud: cloudCover(v), wind: v.wind });
  useRoomStore.setState({ lamps: lampsFor(v, room.scene?.marks), steam: steamFor(v, room.scene?.props), look: vibeStore.getState().look });
  // Only what changed goes to the engine (it re-voices on some changes).
  const next = engineVibe(v) as Record<string, unknown>;
  const flat = Object.fromEntries(Object.entries(next).map(([k, x]) => [k, JSON.stringify(x)]));
  const patch: Record<string, unknown> = {};
  for (const k of Object.keys(next)) if (!lastEngine || lastEngine[k] !== flat[k]) patch[k] = next[k];
  lastEngine = flat;
  if (Object.keys(patch).length) patchVibe(patch as Partial<Vibe>);
}

/** Push every setting again (after the room or the engine was reset behind the store). */
export function syncVibe(): void {
  lastEngine = null;
  push();
}

const slip = () => boardStore.getState().stickies.find((s) => s.kind === "vibe");
const handOnBoard = () => sanitizeHand(slip()?.settings);
const lookOnBoard = () => sanitizeLook(slip()?.look);
const same = (a: HandSettings, b: HandSettings) => JSON.stringify(a) === JSON.stringify(b);

let bridged = false;

/** Start the bridge once per page, after the Board has loaded. */
export function startVibeBridge(): void {
  if (bridged || typeof window === "undefined") return;
  bridged = true;
  vibeStore.getState().replaceHand(handOnBoard());
  vibeStore.getState().setLook(lookOnBoard());
  vibeStore.subscribe((s, prev) => {
    if (s.program !== prev.program || s.hand !== prev.hand || s.look !== prev.look) push();
    if (s.hand !== prev.hand && !same(s.hand, handOnBoard())) boardStore.getState().setVibeSettings(s.hand);
    if (s.look !== prev.look && s.look !== lookOnBoard()) boardStore.getState().setVibeLook(s.look);
  });
  // Another tab (or a reload of the Board) changed the saved hand settings or pan.
  boardStore.subscribe((b, prev) => {
    if (b.stickies === prev.stickies) return;
    const saved = handOnBoard();
    if (!same(saved, vibeStore.getState().hand)) vibeStore.getState().replaceHand(saved);
    const look = lookOnBoard();
    if (look !== vibeStore.getState().look) vibeStore.getState().setLook(look);
  });
  // Lamps and steam need the Still's marks, which arrive with the Scene.
  useRoomStore.subscribe((r, prev) => {
    if (r.scene !== prev.scene)
      useRoomStore.setState({ lamps: lampsFor(currentSettings(), r.scene?.marks), steam: steamFor(currentSettings(), r.scene?.props) });
  });
  syncVibe();
}

// Dev-only: lets a browser console (or a test harness) drive the Vibe.
if (typeof window !== "undefined" && process.env.NODE_ENV !== "production") {
  (window as unknown as { __cozyVibe?: typeof vibeStore }).__cozyVibe = vibeStore;
}
