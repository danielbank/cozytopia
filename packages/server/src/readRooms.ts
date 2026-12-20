/**
 * Reads the designer-delivered rooms in `public/rooms/` (server only): one
 * folder per room with a `room.json`, checked for problems the preview shows.
 */

import "server-only";
import { closeSync, existsSync, openSync, readFileSync, readSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import type { RoomEntry, RoomManifest } from "@cozytopia/room/rooms";
import { manifestFromSceneConfig, type SceneConfig } from "@cozytopia/room/sceneBundle";
import { FIXTURES, bulbOf } from "@cozytopia/room/throw";

/** An image's pixel size from its header (PNG or JPEG), or null. */
export function imageSize(b: Buffer): [number, number] | null {
  if (b.length >= 24 && b.readUInt32BE(0) === 0x89504e47 && b.toString("ascii", 12, 16) === "IHDR") {
    return [b.readUInt32BE(16), b.readUInt32BE(20)];
  }
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  // JPEG: walk the segments to the first start-of-frame (C0–CF, except C4 DHT, C8 JPG, CC DAC).
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) return null;
    const marker = b[i + 1]!;
    if (marker === 0xff) {
      i++;
      continue;
    }
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)];
    }
    i += 2 + b.readUInt16BE(i + 2);
  }
  return null;
}

/** The still's pixel size, when its header can be read. */
function stillSize(file: string): [number, number] | undefined {
  try {
    // The header is near the start; JPEG metadata rarely runs past 64 KB.
    const fd = openSync(file, "r");
    const head = Buffer.alloc(64 * 1024);
    let n: number;
    try {
      n = readSync(fd, head, 0, head.length, 0);
    } finally {
      closeSync(fd);
    }
    const s = imageSize(head.subarray(0, n));
    return s && s[0] > 0 && s[1] > 0 ? s : undefined;
  } catch {
    return undefined;
  }
}

export function readRooms(dir: string): RoomEntry[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((id) => statSync(path.join(dir, id)).isDirectory())
    .sort()
    .map((id): RoomEntry => {
      const folder = path.join(dir, id);
      const problems: string[] = [];
      const file = (name: string | undefined, label: string) => {
        if (!name) return undefined;
        if (!existsSync(path.join(folder, name))) {
          problems.push(`${label} "${name}" is listed in room.json but not in the folder.`);
          return undefined;
        }
        return `/rooms/${id}/${name}`;
      };
      let manifest: RoomManifest | null = null;
      const json = (name: string) => JSON.parse(readFileSync(path.join(folder, name), "utf8")) as unknown;
      if (existsSync(path.join(folder, "scene-config.json"))) {
        // A scene bundle; a room.json beside it adds what the bundle lacks.
        try {
          const overlay = existsSync(path.join(folder, "room.json")) ? (json("room.json") as Partial<RoomManifest>) : {};
          // Bundles don't always name their image: use the folder's.
          const image = readdirSync(folder).find((f) => /\.(jpe?g|png|webp)$/i.test(f));
          manifest = manifestFromSceneConfig(json("scene-config.json") as SceneConfig, overlay, image);
          if (!manifest.files || !("still" in manifest.files) || !manifest.files.still)
            problems.push("No image found for this scene bundle.");
          if (!manifest.windows?.length) problems.push("scene-config.json has no window panes, so no weather will show.");
        } catch (e) {
          problems.push(`scene-config.json (or room.json) isn't valid: ${(e as Error).message}`);
          return { id, manifest: null, problems, urls: {} };
        }
      } else {
        try {
          manifest = json("room.json") as RoomManifest;
        } catch (e) {
          problems.push(
            existsSync(path.join(folder, "room.json"))
              ? `room.json isn't valid JSON: ${(e as Error).message}`
              : "No room.json (or scene-config.json) in this folder.",
          );
          return { id, manifest: null, problems, urls: {} };
        }
      }
      const urls: RoomEntry["urls"] = {};
      const f = manifest.files as Record<string, string | undefined>;
      if (f?.room || f?.view) {
        urls.still = file(f.room, "Room image");
        urls.view = file(f.view, "View image");
        if (f.room && !/\.png$/i.test(f.room)) problems.push("The room image must be a PNG so its glass can be transparent.");
      } else if (f?.still) {
        urls.still = file(f.still, "Still");
        urls.mask = file(f.mask, "Mask");
        if (!f.mask && !manifest.windows?.length)
          problems.push("A single-image room needs a mask (white where the glass is) or window polygons.");
      } else {
        problems.push('room.json needs "files": either {"room", "view"} or {"still", "mask"}.');
      }
      for (const l of manifest.lamps ?? []) {
        if (!(l.x >= 0 && l.x <= 1 && l.y >= 0 && l.y <= 1))
          problems.push(`Lamp "${l.name}" is outside 0–1. Positions are fractions of the image, not pixels.`);
        const bulb = l.bulb ?? l.kind;
        if (bulb !== undefined && !bulbOf(bulb)) problems.push(`Lamp "${l.name}" has bulb "${bulb}"; use warm, cool or flame.`);
        if (l.fixture !== undefined && !FIXTURES.includes(l.fixture))
          problems.push(`Lamp "${l.name}" has fixture "${l.fixture}"; use ${FIXTURES.join(", ")}.`);
      }
      if (manifest.timezone !== undefined) {
        let ok = typeof manifest.timezone === "string" && manifest.timezone.length > 0;
        try {
          if (ok) new Intl.DateTimeFormat("en-US", { timeZone: manifest.timezone });
        } catch {
          ok = false;
        }
        if (!ok)
          problems.push(`"timezone" isn't a time zone this browser knows. Use an IANA name like "Asia/Tokyo" or "America/Los_Angeles".`);
      }
      if (!manifest.vibe) problems.push("No vibe card yet (name, words, colors, music).");
      const stillFile = f?.room ?? f?.still;
      // Only a still drawn with polygon masks needs its size (a mask image or a two-layer room brings its own).
      const needsSize = urls.still && stillFile && !f?.mask && !f?.view;
      const size = needsSize ? stillSize(path.join(folder, stillFile)) : undefined;
      return { id, manifest, problems, urls, ...(size ? { size } : {}) };
    });
}

/**
 * The rooms the site shows and writes its system prompts from: those with a
 * manifest and a still. The page and the server's prompt hashes
 * (scripts/prompt-hashes.ts) both read this, so the hashes always match the
 * prompts the page sends.
 */
export const siteRooms = (dir: string): RoomEntry[] => readRooms(dir).filter((r) => r.manifest && r.urls.still);
