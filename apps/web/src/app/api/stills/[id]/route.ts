import { NextRequest } from "next/server";
import { clientIp, createRateLimiter, sameOrigin } from "@cozytopia/server/guard";
import { isStillId, openStill } from "@cozytopia/server/store";

/**
 * Opens a Generated Still: GET /api/stills/<id> answers its record (the
 * image's URL, the Marking and stars), and pushes its TTL out when fewer than
 * 30 days remain, so any open (the owner, a Room link, a Snapshot) keeps it
 * alive. 404 when it's gone: the Room repaints from its Scene words.
 *
 * Each open costs a Blob operation, so only this site's pages, and a brake
 * per visitor.
 */

const limiter = createRateLimiter(120, 10 * 60_000);

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(req.headers)) return json(403, { error: "Only Cozytopia's own pages open Stills." });
  if (!limiter.allow(clientIp(req.headers))) return json(429, { error: "Too many opens for now." });
  const { id } = await params;
  if (!isStillId(id)) return json(404, { error: "No such Still." });
  try {
    const still = await openStill(id);
    return still ? json(200, { id, still }) : json(404, { error: "No such Still." });
  } catch (err) {
    console.error(`[stills] ${(err as Error).name}`);
    return json(500, { error: "The Still store had a problem." });
  }
}
