/**
 * Who may use the room's AI on the server's own key: pages of this site, a
 * fair number of times each. Share with AI is unaffected: links and
 * `window.cozytopia.request` both go through the page's own fetch, in the
 * student's tab, so they're same-origin like any request the slip makes.
 *
 * The rate limit lives in the function's memory, so it's per instance: a
 * brake on one visitor hammering the route, not a hard cap across the fleet.
 */

import "server-only";

/** Requests one visitor (one IP) may make in a window. Generous: a classroom can share one IP. */
const LIMIT = 60;
const WINDOW_MS = 10 * 60_000;

/** The largest system prompt the page sends is about 35k characters (the patch prompt); room to grow. */
export const MAX_SYSTEM_PROMPT_CHARS = 60_000;
/** A request plus the room's current program, for a patch. */
export const MAX_PROMPT_CHARS = 30_000;
/**
 * A whole Planning conversation, every turn together: the opening message
 * (with the Board) and up to a dozen turns, each repeating the plan so far.
 */
export const MAX_CONVERSATION_CHARS = 80_000;

/**
 * Whether the request came from a page on this site. Browsers send
 * Sec-Fetch-Site and scripts can't change it; without it (an older browser),
 * the Origin must match the Host. Neither stops a determined script outside a
 * browser, but they stop other sites and casual reuse of the endpoint.
 */
export function sameOrigin(headers: Headers): boolean {
  const site = headers.get("sec-fetch-site");
  if (site) return site === "same-origin";
  const origin = headers.get("origin");
  const host = headers.get("x-forwarded-host") ?? headers.get("host");
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

/** The visitor's IP, as Vercel's edge reports it. */
export function clientIp(headers: Headers): string {
  return headers.get("x-real-ip") ?? headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
}

/** A fixed-window counter per key, forgetting windows that have closed. */
export function createRateLimiter(limit = LIMIT, windowMs = WINDOW_MS) {
  const hits = new Map<string, { start: number; count: number }>();
  return {
    /** Counts one request; false when the key is over its limit for this window. */
    allow(key: string, now = Date.now()): boolean {
      // Sweep closed windows now and then so the map can't grow without bound.
      if (hits.size > 10_000) for (const [k, v] of hits) if (now - v.start >= windowMs) hits.delete(k);
      const h = hits.get(key);
      if (!h || now - h.start >= windowMs) {
        hits.set(key, { start: now, count: 1 });
        return true;
      }
      h.count++;
      return h.count <= limit;
    },
  };
}

/**
 * The rooms' gateway key: AI_GATEWAY_ROOM_API_KEY, named like the Planning and
 * paint keys; AI_GATEWAY_API_KEY, its old name, still works.
 */
export const roomGatewayKey = () => process.env.AI_GATEWAY_ROOM_API_KEY || process.env.AI_GATEWAY_API_KEY;
