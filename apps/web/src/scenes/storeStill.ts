// Writing a painted Still, which only the site does: it shrinks the plate to
// WebP with sharp, which the MCP server never loads.
import { put } from "@vercel/blob";
import sharp from "sharp";
import type { Marking, StillRecord } from "@cozytopia/room/still";
import { STILL_SIZE, TTL_DAYS, count, imagePath, newStillId, recordPath, writeOps } from "@cozytopia/server/store";

/** Write a painted Still: the plate as WebP and its record, both on a 60-day TTL. Returns its new id and record. */
export async function storeStill(plate: Buffer, marking: Marking, stars: number): Promise<{ id: string; record: StillRecord }> {
  const id = newStillId();
  const webp = await sharp(plate).resize(STILL_SIZE[0], STILL_SIZE[1], { fit: "cover" }).webp({ quality: 82 }).toBuffer();
  const opts = { access: "public" as const, addRandomSuffix: false, ttlDays: TTL_DAYS, cacheControlMaxAge: 365 * 86_400 };
  const img = await put(imagePath(id), webp, { ...opts, contentType: "image/webp" });
  const record: StillRecord = { v: 1, image: img.url, size: STILL_SIZE, marking, stars: clampStars(stars) };
  const json = JSON.stringify(record);
  await put(recordPath(id), json, { ...opts, contentType: "application/json" });
  // The Still is written: a counter that loses a race twice only undercounts.
  await count({ stills: 1, bytes: webp.length + json.length, ops: 2 * writeOps(TTL_DAYS) }).catch((e) =>
    console.warn(`[stills] usage not counted: ${(e as Error).name}`),
  );
  return { id, record };
}

const clampStars = (s: unknown) => (typeof s === "number" && Number.isFinite(s) ? Math.min(1, Math.max(0, s)) : 0.5);
