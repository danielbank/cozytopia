/**
 * The page's one Setlist, wired to the room: it hears the Vibe (the room's
 * style and centre), new rooms and Patches, asks the room model through the
 * generate route, and hands the band its next Song.
 */

import { swingRatio } from "@/music/expression";
import { createRotation } from "@/music/rotation";
import { readSheets, type SetlistRoom } from "@/music/setlist";
import { getStandard } from "@/music/standards";
import { setSongSource } from "./audio";
import { browserStorage } from "./board/persist";
import { failureMessage } from "./resting";
import { createSetlist, type SetlistDeps } from "./setlist";
import { currentSettings, vibeStore } from "./vibe";

/** Wait for the room's music settings to settle (a room streams in) before asking. */
const SETTLE_MS = 1500;

/** The Patch names that change the music: its style (the Standard, swing, Bounce) or its tempo. */
const MUSIC_NAMES = new Set(["standard", "bpm", "swing", "swingStyle", "bounce"]);
export const changesMusic = (names: readonly string[]) => names.some((n) => MUSIC_NAMES.has(n));

/** One batch from the room model, through the page's own generate route (its guards and Resting apply). */
const fetchSheets: SetlistDeps["fetchSheets"] = async (room, signal) => {
  if (typeof navigator !== "undefined" && navigator.onLine === false) throw new Error("offline");
  const res = await fetch("/api/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ purpose: "setlist", room }),
    signal,
  });
  if (!res.ok) throw new Error(failureMessage(res.status, await res.text().catch(() => "")));
  const body = (await res.json()) as { sheets?: unknown };
  return readSheets(body.sheets, room.pool);
};

export const setlist = createSetlist({ fetchSheets, storage: browserStorage(), rng: Math.random, now: () => Date.now() });

/** The room in words (its name, the request that made it), for the model. */
let words = "";
export function setRoomWords(text: string): void {
  words = text.replace(/\s+/g, " ").trim().slice(0, 300);
}

/** The room as the Setlist reads it, or null while there's no song yet. */
export function roomNow(): SetlistRoom | null {
  const v = currentSettings();
  const s = getStandard(v.standard);
  if (!s) return null;
  const pool = createRotation(s, v.bpm, () => 0).pool().map((x) => x.id);
  return {
    mood: s.mood,
    feel: s.feel,
    pool,
    centre: { bpm: v.bpm, swing: swingRatio(v.swing), swingStyle: v.swingStyle, bounce: v.bounce },
    ...(words ? { words } : {}),
    hour: v.hour,
  };
}

const styleKey = (r: SetlistRoom | null) => (r ? `${r.mood}-${r.feel}|${r.pool[0] ?? ""}` : "");
const centreKey = (r: SetlistRoom | null) => (r ? JSON.stringify(r.centre) : "");

let timer: ReturnType<typeof setTimeout> | null = null;
/** A reset is owed (a new room, or a Patch that changed the music) once the room settles. */
let owed = false;
/** In a room (not the lobby): only then is the model asked. */
let inRoom = false;

function settle() {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    const r = roomNow();
    if (!owed || !r || !inRoom) return;
    owed = false;
    void setlist.reset(r);
  }, SETTLE_MS);
}

/** A new room or quick scene: the Setlist empties now and asks again once the room is in. */
export function setlistNewRoom(): void {
  inRoom = true;
  setlist.clear();
  owed = true;
  settle();
}

/** Back to the lobby: nothing is asked for until the next room. */
export function setlistLeftRoom(): void {
  inRoom = false;
  owed = false;
  setlist.clear();
}

/** A Patch landed: one that changed the music rewrites the Setlist (the playing Song plays on). */
export function setlistPatched(names: readonly string[]): void {
  if (!changesMusic(names)) return;
  owed = true;
  settle();
}

let started = false;

/** Start once per page, after the Vibe bridge. */
export function startSetlistBridge(): void {
  if (started || typeof window === "undefined") return;
  started = true;
  setSongSource(() => setlist.take()?.pick ?? null);
  let last = roomNow();
  vibeStore.subscribe(() => {
    const r = roomNow();
    if (styleKey(r) !== styleKey(last)) {
      // A different song or style for the room: a fresh Setlist once it settles.
      owed = true;
      settle();
    } else if (r && centreKey(r) !== centreKey(last)) {
      // A slider moved the centre: clamp what's queued, no call.
      setlist.recentre(r.centre);
    }
    last = r;
  });
}
