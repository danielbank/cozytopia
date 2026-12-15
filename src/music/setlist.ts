/**
 * Song sheets the room model writes, five at a time, for the Setlist: the
 * prompt that asks for them, and the reader that turns the model's reply into
 * sheets the band can play. Nothing the model writes is trusted: an unknown
 * Standard or an unplayable Hook drops the sheet; numbers are clamped.
 *
 * Shared by the server route (which asks) and the page (which clamps each
 * sheet to the room's centre before it plays). Pure.
 */

import { swingRatio } from "./expression";
import { MAX_BOUNCE, isSwingStyle } from "./groove";
import { sanitizeMotif } from "./motif";
import { bounceRange, swingRange, tempoRange, type RoomCentre, type SongSheet } from "./sheet";
import { createRotation } from "./rotation";
import { getStandard, type Feel, type Mood, type Standard } from "./standards";

/** One call writes this many sheets. */
export const SHEETS_PER_CALL = 5;
/** The longest title kept. */
export const MAX_TITLE = 48;
/** The most Standards a request may offer the model (a rotation can hold more: the room's own comes first). */
export const MAX_POOL = 16;
/** The most words about the room a request may carry. */
export const MAX_WORDS = 300;

/** Any tempo the model writes is read inside this, before the room's centre clamps it. */
const TEMPO_BOUNDS = [50, 140] as const;

/** A room's style: the mood and feel of its Standard. The cache and Liked Songs are kept by it. */
export type StyleKey = `${Mood}-${Feel}`;
export const styleOf = (s: { mood: Mood; feel: Feel }): StyleKey => `${s.mood}-${s.feel}`;

/** What the model is told about the room. */
export interface SetlistRoom {
  mood: Mood;
  feel: Feel;
  /** The Standards it may pick from (the room's rotation). */
  pool: string[];
  /** The room's centre: tempo, swing (0.54–0.67), swing style, Bounce. */
  centre: RoomCentre;
  /** The room in words (its name, the request that made it), if any. */
  words?: string;
  /** The room's hour, 0–24. */
  hour?: number;
}

/**
 * The Standards a room anchored on `anchor` at `bpm` offers the model: its
 * rotation, the anchor first, at most MAX_POOL (so the server, which keeps
 * the first MAX_POOL, never drops the room's own).
 */
export function roomPool(anchor: Standard, bpm: number): string[] {
  const rest = createRotation(anchor, bpm, () => 0)
    .pool()
    .map((s) => s.id)
    .filter((id) => id !== anchor.id);
  return [anchor.id, ...rest].slice(0, MAX_POOL);
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() && Number.isFinite(Number(v)) ? Number(v) : null);
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** A title as shown: one line, no markup, at most MAX_TITLE characters. */
export function cleanTitle(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const t = raw.replace(/[\u0000-\u001f\u007f<>`*_#]/g, " ").replace(/\s+/g, " ").trim().replace(/^["'“”]+|["'“”]+$/g, "").trim();
  return t ? t.slice(0, MAX_TITLE).trim() : undefined;
}

/**
 * One sheet as written by the model (or read back from storage or a
 * Snapshot), or null if it can't be played. `pool`, when given, is the only
 * Standards allowed; otherwise any known Standard is. Its numbers are kept
 * inside what the band can play, not yet clamped to a room's centre.
 *
 * `swing` is the 0–1 amount the model writes (`from: "model"`), or the ratio
 * a sheet keeps once read (0.54–0.67: stored, in a Snapshot, or sent on by
 * the server).
 */
export function readSheet(raw: unknown, pool?: readonly string[], { from = "stored" }: { from?: "model" | "stored" } = {}): SongSheet | null {
  if (!isRecord(raw)) return null;
  const standard = typeof raw.standard === "string" ? raw.standard.trim() : "";
  if (!getStandard(standard) || (pool && !pool.includes(standard))) return null;
  const h = isRecord(raw.hook) ? raw.hook : {};
  const degrees = Array.isArray(h.degrees) && h.degrees.every((d) => d === null || num(d) !== null) ? h.degrees.map((d) => (d === null ? null : num(d)!)) : null;
  const durations = Array.isArray(h.durations) && h.durations.every((d) => num(d) !== null && num(d)! > 0) ? h.durations.map((d) => num(d)!) : null;
  const hook = degrees && durations ? sanitizeMotif({ degrees, durations }) : null;
  if (!hook) return null;
  const tempo = num(raw.tempo);
  if (tempo === null) return null;
  const swingIn = num(raw.swing);
  const swing = swingIn === null ? swingRatio(0.5) : from === "model" ? swingRatio(clamp(swingIn, 0, 1)) : clamp(swingIn, 0.5, 2 / 3);
  const bounce = num(raw.bounce);
  const title = cleanTitle(raw.title);
  return {
    standard,
    hook,
    tempo: Math.round(clamp(tempo, TEMPO_BOUNDS[0], TEMPO_BOUNDS[1])),
    swingStyle: isSwingStyle(raw.swingStyle) ? raw.swingStyle : "16th",
    swing,
    bounce: bounce === null ? 2 : clamp(Math.round(bounce), 0, MAX_BOUNCE),
    ...(title ? { title } : {}),
  };
}

/** A sheet inside the room's centre: tempo ±8 (inside 70–92 unless the room is outside), Bounce ±1, swing a touch either side. */
export function clampSheet(sheet: SongSheet, centre: RoomCentre): SongSheet {
  const [tLo, tHi] = tempoRange(centre.bpm);
  const [bLo, bHi] = bounceRange(centre.bounce);
  const [sLo, sHi] = swingRange(centre.swing);
  return { ...sheet, tempo: clamp(Math.round(sheet.tempo), tLo, tHi), bounce: clamp(sheet.bounce, bLo, bHi), swing: clamp(sheet.swing, sLo, sHi) };
}

/** The JSON in a reply: a code fence or a sentence around it is ignored. */
function jsonIn(text: string): unknown {
  const body = text.replace(/```[\w-]*\n?/g, "").trim();
  const start = body.search(/[[{]/);
  if (start < 0) return null;
  const end = Math.max(body.lastIndexOf("}"), body.lastIndexOf("]"));
  try {
    return JSON.parse(body.slice(start, end + 1)) as unknown;
  } catch {
    return null;
  }
}

/** The playable sheets in the model's reply (at most SHEETS_PER_CALL); bad ones are dropped. */
export function readSheets(reply: unknown, pool?: readonly string[], opts: { from?: "model" | "stored" } = {}): SongSheet[] {
  const raw = typeof reply === "string" ? jsonIn(reply) : reply;
  const list = Array.isArray(raw) ? raw : isRecord(raw) && Array.isArray(raw.sheets) ? raw.sheets : [];
  return list
    .slice(0, SHEETS_PER_CALL * 2)
    .map((s) => readSheet(s, pool, opts))
    .filter((s): s is SongSheet => s !== null)
    .slice(0, SHEETS_PER_CALL);
}

/** A room as sent by the page (untrusted): null if it can't be used. */
export function readSetlistRoom(raw: unknown): SetlistRoom | null {
  if (!isRecord(raw)) return null;
  const mood = raw.mood === "major" || raw.mood === "minor" ? raw.mood : null;
  const feel = (["swing", "ballad", "bossa", "modal", "blues"] as const).find((f) => f === raw.feel) ?? null;
  const pool = Array.isArray(raw.pool) ? raw.pool.filter((id): id is string => typeof id === "string" && !!getStandard(id)).slice(0, MAX_POOL) : [];
  const c = isRecord(raw.centre) ? raw.centre : {};
  const bpm = num(c.bpm);
  if (!mood || !feel || pool.length === 0 || bpm === null) return null;
  const words = typeof raw.words === "string" ? raw.words.replace(/\s+/g, " ").trim().slice(0, MAX_WORDS) : "";
  const hour = num(raw.hour);
  return {
    mood,
    feel,
    pool: [...new Set(pool)],
    centre: {
      bpm: Math.round(clamp(bpm, 40, 160)),
      swing: clamp(num(c.swing) ?? 0.6, 0.5, 2 / 3),
      swingStyle: isSwingStyle(c.swingStyle) ? c.swingStyle : "16th",
      bounce: clamp(Math.round(num(c.bounce) ?? 2), 0, MAX_BOUNCE),
    },
    ...(words ? { words } : {}),
    ...(hour === null ? {} : { hour: clamp(hour, 0, 24) }),
  };
}

/** The room model's instructions for a batch of sheets: short, so a cheap model answers fast. */
export const SETLIST_SYSTEM = `You write Song sheets for a cozy lo-fi jazz radio. Reply with JSON only, no prose:
{"sheets":[5 sheets]}
Each sheet: {"title","standard","hook","tempo","swingStyle","swing","bounce"}
- title: a made-up cozy title, 2-5 words, never a real song's name.
- standard: one id from the list given.
- hook: {"degrees":[4-8 scale degrees, 1 = tonic, 8 = octave, null = rest],"durations":[same count, in eighths: 1 = eighth, 2 = quarter, 4 = half; total 6-16]}. Singable: mostly steps, at most one leap, ending on 1, 3 or 5.
- tempo: bpm, within 8 of the room's.
- swingStyle: "16th" mostly, "8th" now and then.
- swing: 0-1 (0 near straight, 1 lazy triplet), near the room's.
- bounce: whole number 0-5 (0 straight-ahead, 5 bounciest), within 1 of the room's.
Make the five differ: other Standards, tempos and hooks.`;

/** The room, as the model reads it. */
export function setlistPrompt(room: SetlistRoom): string {
  const swingAmount = (room.centre.swing - 0.54) / (2 / 3 - 0.54);
  const lines = [
    room.words ? `Room: ${room.words}` : null,
    room.hour === undefined ? null : `Hour: ${Math.floor(room.hour)}:00`,
    `Mood ${room.mood}, feel ${room.feel}.`,
    `Room's centre: ${room.centre.bpm} bpm, swing ${clamp(swingAmount, 0, 1).toFixed(2)}, ${room.centre.swingStyle} swing, bounce ${room.centre.bounce}.`,
    `Standards: ${room.pool.map((id) => `${id} (${getStandard(id)?.title ?? id})`).join(", ")}`,
  ];
  return lines.filter(Boolean).join("\n");
}
