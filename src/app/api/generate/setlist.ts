/**
 * The Setlist's batch call: the room model writes five Song sheets for the
 * room it's told about. The prompt is the server's own (the page sends only
 * the room), and the reply is read and validated here before it goes back;
 * the page clamps each sheet to the room's centre again before it plays.
 */

import { SETLIST_SYSTEM, readSetlistRoom, readSheets, setlistPrompt } from "@cozytopia/music/setlist";
import type { SongSheet } from "@cozytopia/music/sheet";

/** The model call: system and user messages in, the reply's text out. */
export type Complete = (system: string, user: string) => Promise<string>;

export type SetlistResult = { ok: true; sheets: SongSheet[] } | { ok: false; status: number; error: string };

/** Ask for a batch for `rawRoom` (as the page sent it) and keep the sheets that can play. */
export async function writeSheets(complete: Complete, rawRoom: unknown): Promise<SetlistResult> {
  const room = readSetlistRoom(rawRoom);
  if (!room) return { ok: false, status: 400, error: "Missing or unreadable room for the Setlist." };
  const reply = await complete(SETLIST_SYSTEM, setlistPrompt(room));
  const sheets = readSheets(reply, room.pool, { from: "model" });
  return sheets.length ? { ok: true, sheets } : { ok: false, status: 502, error: "The room model wrote no playable Song sheets." };
}
