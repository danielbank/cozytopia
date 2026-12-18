import { NextRequest } from "next/server";
import { checkBotId } from "botid/server";
import { clientIp, sameOrigin } from "../generate/guard";
import { makeShortLink, roomLinkOf, type ShortLinkResult } from "@/share/server/shortLinks";
import { readFragment } from "@/share/snapshot";

/**
 * Makes a short Room link (`/g/<words>-<tail>`) for a long one.
 *
 * POST { link, words, prompt? }: `link` is the long Room link (its `#s=`
 * fragment, or the whole URL), `words` the sender's for the slug, `prompt` the
 * words the room was asked for. Answers `{ ok: true, slug, url }`, or
 * `{ ok: false, kind, reason }`; on any refusal the page sends the long link.
 * Only this site's pages, a browser (BotID), and a few dozen links per visitor.
 */

/** A long Room link is at most a few thousand characters; this is plenty. */
const MAX_BODY_CHARS = 40_000;

const reply = (body: ShortLinkResult | { ok: false; kind: "invalid"; reason: string }, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
const invalid = (reason: string, status = 400) => reply({ ok: false, kind: "invalid", reason }, status);

export async function POST(req: NextRequest) {
  if (!sameOrigin(req.headers)) return invalid("Short links are made from Cozytopia's own pages.", 403);
  if (process.env.VERCEL) {
    const bot = await checkBotId();
    if (bot.isBot && !bot.isVerifiedBot) return invalid("Short links are made from Cozytopia's own pages.", 403);
  }
  const text = await req.text();
  if (text.length > MAX_BODY_CHARS) return invalid("That link is too long to keep.", 413);
  let raw: { link?: unknown; words?: unknown; prompt?: unknown };
  try {
    raw = JSON.parse(text) as typeof raw;
  } catch {
    return invalid("Send JSON: { link, words }.");
  }
  if (typeof raw.link !== "string" || typeof raw.words !== "string") return invalid("Send JSON: { link, words }.");
  const hash = raw.link.slice(raw.link.indexOf("#") + 1);
  const room = roomLinkOf(await readFragment(hash));
  if ("reason" in room) return invalid(`That isn't a Room link: ${room.reason}.`);
  const made: ShortLinkResult = await makeShortLink(
    { snapshot: room.snapshot, words: raw.words, prompt: typeof raw.prompt === "string" ? raw.prompt : undefined },
    { origin: req.nextUrl.origin, caller: clientIp(req.headers), signal: req.signal },
  ).catch((e: unknown) => {
    // The store didn't answer: the page sends the long link.
    console.warn(`[links] couldn't keep a short link: ${(e as Error).name}`);
    return { ok: false, kind: "unchecked", reason: "Couldn't make a short link just now. Send the long link instead." };
  });
  return reply(made, made.ok ? 200 : made.kind === "resting" || made.kind === "full" ? 429 : made.kind === "unchecked" ? 503 : 422);
}
