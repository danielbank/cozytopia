/**
 * PROTOTYPE (mcp-app branch): what the `open_room` tool does with a Snapshot.
 * Read with the same `readSnapshot` a setup link goes through; nothing new is invented.
 */

import { readSnapshot } from "@cozytopia/room/share/snapshot";
import { RECORDED_SCENES } from "@cozytopia/room/scenes";
import { siteRooms } from "@cozytopia/server/readRooms";
import { PUBLIC_ROOMS } from "@/publicRooms";
import { localDate } from "@cozytopia/room/board/countdown";
import { openStill, type StillRecord } from "@cozytopia/server/store";
import { isStillId } from "@cozytopia/room/painted";
import type { EmbeddedRoom } from "./view/main";

const DEFAULT_SCENE = "kyiv-podil";
const DEFAULT_ROOM = "kyiv-study-alcove";
const sceneIds = RECORDED_SCENES.map((s) => s.id);

export type OpenResult = { ok: true; room: EmbeddedRoom; dropped: string[] } | { ok: false; reason: string };

/** The Scene ids a program names. */
const namedRooms = (program: string) => new Set([DEFAULT_ROOM, ...[...program.matchAll(/Scene\(\s*"([^"]+)"/g)].map((m) => m[1]!)]);

const titleOf = (program: string) => /Room\(\s*"((?:[^"\\]|\\.)*)"/.exec(program)?.[1] ?? "Your room";

/** Painted Stills the program names, opened here (the frame can't reach /api/stills): a lookup also keeps each alive. */
async function paintedStills(program: string): Promise<Record<string, StillRecord>> {
  const ids = [...new Set([...program.matchAll(/"([A-Za-z0-9_-]{22})"/g)].map((m) => m[1]!).filter(isStillId))].slice(0, 3);
  const out: Record<string, StillRecord> = {};
  await Promise.all(
    ids.map(async (id) => {
      try {
        const r = await openStill(id);
        if (r) out[id] = r;
      } catch (e) {
        console.error(`[mcp] still ${(e as Error).name}`);
      }
    }),
  );
  return out;
}

export async function openRoom(raw: unknown, now = Date.now()): Promise<OpenResult> {
  const read = readSnapshot(raw, { today: localDate(new Date(now)), now, sceneIds, defaultScene: DEFAULT_SCENE });
  if (!read.ok) return { ok: false, reason: read.reason };
  const o = read.opened;
  if (o.room.kind === "prompt") {
    return {
      ok: false,
      reason:
        "a {prompt} room needs the model, which this app doesn't call. Send room as {program} (OpenUI Lang, see /agents) or {scene} (a quick scene id)",
    };
  }
  const scene = o.room.kind === "scene" ? RECORDED_SCENES.find((s) => s.id === (o.room as { id: string }).id)! : null;
  const program = scene ? scene.program : (o.room as { program: string }).program;
  const names = namedRooms(program);
  const rooms = siteRooms(PUBLIC_ROOMS)
    .filter((r) => names.has(r.id))
    .map((r) => ({ ...r, problems: [] }));
  const dropped: string[] = [];
  if (o.fellBack) dropped.push("the room couldn't be read, so it opened in the default scene");
  if (o.planDropped) dropped.push("the board or System couldn't be read, so no stickies came");
  if (o.newer) dropped.push("it was written by a newer Cozytopia, so only its room opened");
  const stills = await paintedStills(program);
  if ([...program.matchAll(/"([A-Za-z0-9_-]{22})"/g)].some((m) => isStillId(m[1]) && !stills[m[1]!]))
    dropped.push("a painted Still it names has expired, so that room shows unpainted");
  return {
    ok: true,
    dropped,
    room: { ok: true, title: scene ? scene.title : titleOf(program), program, isScene: !!scene, opened: o, rooms, stills },
  };
}
