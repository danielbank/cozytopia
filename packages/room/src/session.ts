/**
 * The last live room, saved so "Continue your room" can bring it back after a
 * reload: the program (re-rendered without streaming), its generation id and
 * the delivery ledger (so its stickies don't land twice).
 *
 * `vibe` is the slot for hand-set Vibe settings; it stays null until the
 * Vibe store saves into it.
 */

import { browserStorage, type StorageLike } from "./board/persist";

export const ROOM_KEY = "cozytopia.room.v1";
const MAX_PROGRAM_CHARS = 20_000;

export interface SavedRoom {
  v: 1;
  title: string;
  prompt: string;
  program: string;
  generation: string;
  delivered: string[];
  /** What each delivered statement said, and the sticky it landed as (so Patches can still rewrite them). */
  signatures?: Record<string, string>;
  landed?: Record<string, string>;
  vibe: unknown | null;
  savedAt: number;
}

export function saveRoom(room: Omit<SavedRoom, "v" | "savedAt">, storage: StorageLike | null = browserStorage()): boolean {
  if (!storage || !room.program.trim() || room.program.length > MAX_PROGRAM_CHARS) return false;
  try {
    storage.setItem(ROOM_KEY, JSON.stringify({ v: 1, ...room, savedAt: Date.now() } satisfies SavedRoom));
    return true;
  } catch {
    return false;
  }
}

export function loadRoom(storage: StorageLike | null = browserStorage()): SavedRoom | null {
  if (!storage) return null;
  try {
    const raw = JSON.parse(storage.getItem(ROOM_KEY) ?? "null") as Partial<SavedRoom> | null;
    if (!raw || raw.v !== 1) return null;
    if (typeof raw.program !== "string" || !raw.program.trim() || raw.program.length > MAX_PROGRAM_CHARS) return null;
    if (typeof raw.generation !== "string" || !raw.generation) return null;
    const mine = (k: unknown): k is string => typeof k === "string" && k.startsWith(`${raw.generation}:`);
    const delivered = Array.isArray(raw.delivered) ? raw.delivered.filter(mine) : [];
    const record = (r: unknown) =>
      r && typeof r === "object"
        ? (Object.fromEntries(
            Object.entries(r as Record<string, unknown>).filter(([k, v]) => mine(k) && typeof v === "string" && v.length <= 4000),
          ) as Record<string, string>)
        : {};
    return {
      v: 1,
      title: typeof raw.title === "string" ? raw.title.slice(0, 120) : "Your room",
      prompt: typeof raw.prompt === "string" ? raw.prompt.slice(0, 2000) : "",
      program: raw.program,
      generation: raw.generation,
      delivered,
      signatures: record(raw.signatures),
      landed: record(raw.landed),
      vibe: raw.vibe ?? null,
      savedAt: typeof raw.savedAt === "number" ? raw.savedAt : 0,
    };
  } catch {
    return null;
  }
}
