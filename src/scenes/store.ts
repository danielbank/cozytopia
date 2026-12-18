/**
 * Where Generated Stills live: one public Vercel Blob store, each Still under
 * an unguessable id as `stills/<id>/still.webp` (the plate) and
 * `stills/<id>/still.json` (its record: the Marking and stars).
 *
 * Every blob is written with a 60-day TTL (counted from upload). Each open
 * pushes it out again when fewer than 30 days remain, so a Still lives at
 * least 30 days after its last open; one opened past 730 days is re-written.
 *
 * A Hobby store that goes over any quota locks for 30 days and hides every
 * Still, so a monthly usage counter (`meta/usage-YYYY-MM.json`) stops new
 * paints at 80% of the Advanced Operations or storage quota. Existing Stills
 * keep loading. Short Room links (`links/<slug>.json`, see
 * src/share/server/shortLinks.ts) live in the same store on their own share of
 * those operations, so neither can use up the other's.
 */

import { randomBytes } from "node:crypto";
import { BlobNotFoundError, get, head, put, setTtl } from "@vercel/blob";
import sharp from "sharp";
import type { Marking } from "./marking";

export const TTL_DAYS = 60;
/** When fewer days than this remain, an open pushes the TTL out. */
const MIN_LEFT_DAYS = 30;
/** Blob's longest TTL; a Still past it is re-written to restart its clock. */
export const MAX_TTL_DAYS = 730;
const DAY = 86_400_000;

/** A plate's pixel size: every Still is one 16:9 plate. */
const STILL_SIZE: [number, number] = [2560, 1440];

/** A Still's id: 128 random bits as 22 URL-safe characters, derived from nothing. */
export const newStillId = () => randomBytes(16).toString("base64url");
export const isStillId = (s: unknown): s is string => typeof s === "string" && /^[A-Za-z0-9_-]{22}$/.test(s);

const imagePath = (id: string) => `stills/${id}/still.webp`;
const recordPath = (id: string) => `stills/${id}/still.json`;

/** What `still.json` holds: everything the Room canvas needs beside the image. */
export interface StillRecord {
  v: 1;
  /** The plate's public URL. */
  image: string;
  size: [number, number];
  /** Windows (snapped, with `front` outlines), Painted sky, Sky, Lamps and the cup, as fractions. */
  marking: Marking;
  /** How many stars its clear night shows, 0–1 (the brief's). */
  stars: number;
}

// --- The quota guard -----------------------------------------------------------------

export interface Usage {
  /** New Stills written this month. */
  stills: number;
  /** Bytes written this month. */
  bytes: number;
  /** Advanced Operations spent this month by our own writes (puts, TTL charges, this counter). */
  ops: number;
  /** Short Room links written this month. */
  links: number;
  /** The part of `ops` short Room links spent (their writes, TTL charges and counts). */
  linkOps: number;
  /** The day (YYYY-MM-DD, UTC) `linksToday` counts. */
  linkDay?: string;
  /** Short Room links written on `linkDay`. */
  linksToday?: number;
}

/** Hobby's Blob quotas, overridable for a bigger plan. */
const quotas = () => ({
  ops: Number(process.env.BLOB_QUOTA_ADVANCED_OPS) || 2_000,
  bytes: Number(process.env.BLOB_QUOTA_BYTES) || 1_000_000_000,
});
const GUARD_SHARE = 0.8;
/** Short Room links' share of the guarded operations; paints get the rest. */
const LINK_SHARE = 0.2;
/**
 * At most this part of links' monthly share in one day, so one busy caller (or
 * many) can't spend the month's short links in an afternoon.
 */
const LINK_DAY_SHARE = 0.1;

/** One Advanced Operation per write, plus one per started 60 days of TTL it sets. */
export const writeOps = (ttlDays: number) => 1 + Math.ceil(ttlDays / 60);
/** `setTtl` costs only the TTL charge. */
export const ttlOps = (ttlDays: number) => Math.ceil(ttlDays / 60);

/**
 * Whether a new paint would stay under 80% of the quotas. Storage counts what
 * this month and last month wrote: with a 60-day TTL, older Stills are gone
 * unless they're being opened (whose bytes are a small share).
 */
export function underGuard(now: Usage, last: Usage, q = quotas()): boolean {
  const next = 2 * writeOps(TTL_DAYS) + 1;
  if (now.ops - (now.linkOps ?? 0) + next > GUARD_SHARE * (1 - LINK_SHARE) * q.ops) return false;
  // Links' opens can run past their share: the whole store stays under its guard all the same.
  if (now.ops + next > GUARD_SHARE * q.ops) return false;
  return now.bytes + last.bytes < GUARD_SHARE * q.bytes;
}

/** A short Room link's write: the link and its count. */
const LINK_WRITE_OPS = writeOps(TTL_DAYS) + 1;

/**
 * Whether a new short Room link stays inside links' share (and today's part of
 * it), and the whole store under its guard. `day` is today, as `linkDay` writes it.
 */
export function linksUnderGuard(now: Usage, last: Usage, day: string, q = quotas()): boolean {
  const share = GUARD_SHARE * LINK_SHARE * q.ops;
  if ((now.linkOps ?? 0) + LINK_WRITE_OPS > share) return false;
  const today = now.linkDay === day ? (now.linksToday ?? 0) : 0;
  if ((today + 1) * LINK_WRITE_OPS > Math.max(LINK_WRITE_OPS, LINK_DAY_SHARE * share)) return false;
  if (now.ops + LINK_WRITE_OPS > GUARD_SHARE * q.ops) return false;
  return now.bytes + last.bytes < GUARD_SHARE * q.bytes;
}

const monthOf = (t: number) => new Date(t).toISOString().slice(0, 7);
const dayOf = (t: number) => new Date(t).toISOString().slice(0, 10);
const usagePath = (month: string) => `meta/usage-${month}.json`;
const ZERO: Usage = { stills: 0, bytes: 0, ops: 0, links: 0, linkOps: 0 };

async function readUsage(month: string): Promise<{ usage: Usage; etag?: string }> {
  const r = await get(usagePath(month), { access: "public", useCache: false });
  if (!r || r.statusCode !== 200) return { usage: { ...ZERO } };
  const usage = { ...ZERO, ...((await new Response(r.stream).json()) as Partial<Usage>) };
  return { usage, etag: r.blob.etag };
}

/** Whether new paints are allowed this month. */
export async function paintsAllowed(now = Date.now()): Promise<boolean> {
  const [cur, prev] = await Promise.all([readUsage(monthOf(now)), readUsage(monthOf(now - 31 * DAY))]);
  return underGuard(cur.usage, prev.usage);
}

/** Whether new short Room links are allowed this month. */
export async function linksAllowed(now = Date.now()): Promise<boolean> {
  const [cur, prev] = await Promise.all([readUsage(monthOf(now)), readUsage(monthOf(now - 31 * DAY))]);
  return linksUnderGuard(cur.usage, prev.usage, dayOf(now));
}

/**
 * Add to this month's counter (its own write is counted too, and in `linkOps`
 * when it counts a link's). Retries once when another write got there first.
 */
export async function count(add: Partial<Usage>, now = Date.now()) {
  const month = monthOf(now);
  const forLinks = !!(add.links || add.linkOps);
  const day = dayOf(now);
  for (let i = 0; i < 2; i++) {
    const { usage, etag } = await readUsage(month);
    const today = usage.linkDay === day ? (usage.linksToday ?? 0) : 0;
    const next: Usage = {
      ...(add.links || usage.linkDay === day ? { linkDay: day, linksToday: today + (add.links ?? 0) } : {}),
      stills: usage.stills + (add.stills ?? 0),
      bytes: usage.bytes + (add.bytes ?? 0),
      ops: usage.ops + (add.ops ?? 0) + 1,
      links: usage.links + (add.links ?? 0),
      linkOps: usage.linkOps + (add.linkOps ?? 0) + (forLinks ? 1 : 0),
    };
    try {
      await put(usagePath(month), JSON.stringify(next), { access: "public", contentType: "application/json", addRandomSuffix: false, allowOverwrite: true, cacheControlMaxAge: 60, ...(etag ? { ifMatch: etag } : {}) });
      return;
    } catch (e) {
      if (i === 1 || (e as Error).name !== "BlobPreconditionFailedError") throw e;
    }
  }
}

// --- Writing and opening ---------------------------------------------------------------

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
  await count({ stills: 1, bytes: webp.length + json.length, ops: 2 * writeOps(TTL_DAYS) }).catch((e) => console.warn(`[stills] usage not counted: ${(e as Error).name}`));
  return { id, record };
}

const clampStars = (s: unknown) => (typeof s === "number" && Number.isFinite(s) ? Math.min(1, Math.max(0, s)) : 0.5);

/** What an open does to a Still's TTL: nothing, push it to `ttlDays` (counted from upload), or re-write it. */
export function ttlAfterOpen(uploadedAt: Date, expiresAt: Date | undefined, now = Date.now()): { setTtl: number } | { rewrite: true } | null {
  if (expiresAt && expiresAt.getTime() - now >= MIN_LEFT_DAYS * DAY) return null;
  const ttlDays = Math.ceil((now - uploadedAt.getTime()) / DAY) + TTL_DAYS;
  return ttlDays > MAX_TTL_DAYS ? { rewrite: true } : { setTtl: ttlDays };
}

/**
 * A JSON record in the store, by path: the record and its blob's head, or null
 * when it's gone (expired, or never was).
 */
export async function openRecord<T>(path: string): Promise<{ record: T; meta: { url: string; uploadedAt: Date; expiresAt?: Date } } | null> {
  let meta;
  try {
    meta = await head(path);
  } catch (e) {
    if (e instanceof BlobNotFoundError) return null;
    throw e;
  }
  const res = await fetch(meta.url, { cache: "no-store" });
  if (!res.ok) return null;
  return { record: (await res.json()) as T, meta };
}

/**
 * What an open does for blobs whose record was just opened: push their TTL out
 * when it's running low (`urls` are the blobs, the record's first), or, past
 * Blob's longest TTL, `rewrite` them (answering how many it wrote). Counted,
 * in links' share when `links`. Best-effort: a failure is only logged under `tag`.
 */
export async function extendOnOpen(
  meta: { uploadedAt: Date; expiresAt?: Date },
  { urls, rewrite, links = false, tag }: { urls: string[]; rewrite: () => Promise<number>; links?: boolean; tag: string },
  now = Date.now(),
): Promise<void> {
  const next = ttlAfterOpen(meta.uploadedAt, meta.expiresAt, now);
  if (!next) return;
  const counted = (ops: number) => count(links ? { ops, linkOps: ops } : { ops }, now);
  try {
    if ("setTtl" in next) {
      await setTtl(urls, { ttlDays: next.setTtl });
      await counted(urls.length * ttlOps(next.setTtl));
    } else {
      const writes = await rewrite();
      if (writes) await counted(writes * writeOps(TTL_DAYS));
    }
  } catch (e) {
    console.warn(`[${tag}] couldn't extend a TTL: ${(e as Error).name}`);
  }
}

/**
 * Open a Still: its record, with the TTL pushed out when it's running low.
 * Null when it's gone (expired, or never was). Extending is best-effort: a
 * failure there still returns the record.
 */
export async function openStill(id: string, now = Date.now()): Promise<StillRecord | null> {
  const opened = await openRecord<StillRecord>(recordPath(id));
  if (!opened) return null;
  const { record, meta } = opened;
  await extendOnOpen(
    meta,
    {
      urls: [meta.url, record.image],
      tag: "stills",
      rewrite: async () => {
        const img = await fetch(record.image, { cache: "no-store" });
        if (!img.ok) return 0;
        const opts = { access: "public" as const, addRandomSuffix: false, allowOverwrite: true, ttlDays: TTL_DAYS };
        await put(imagePath(id), Buffer.from(await img.arrayBuffer()), { ...opts, contentType: "image/webp", cacheControlMaxAge: 365 * 86_400 });
        await put(recordPath(id), JSON.stringify(record), { ...opts, contentType: "application/json" });
        return 2;
      },
    },
    now,
  );
  return record;
}
