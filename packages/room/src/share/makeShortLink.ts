/**
 * The page's side of short Room links: asks /api/links to keep a long Room
 * link under the sender's words, once per link and words, so pressing Copy
 * link again (or showing the QR code) reuses the short link until what's ticked
 * or written changes.
 */

/** Why a short link wasn't made, in words for Share. */
class ShortLinkRefused extends Error {}

const made = new Map<string, Promise<string>>();

/**
 * Refusals that would come back the same way: kept, so they aren't asked
 * again. A 403 (not this site's page, or BotID unsure) isn't about the card:
 * it's asked again next time.
 */
const FINAL = new Set(["invalid", "refused", "links"]);

export function shortLinkFor(long: string, words: string): Promise<string> {
  const key = `${words}\n${long}`;
  const known = made.get(key);
  if (known) return known;
  const p = (async () => {
    const res = await fetch("/api/links", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ link: long, words }),
    }).catch(() => null);
    if (!res) {
      made.delete(key);
      throw new ShortLinkRefused("Couldn't reach Cozytopia for a short link. Send the long link instead.");
    }
    const body = (await res.json().catch(() => null)) as { ok?: boolean; url?: unknown; kind?: string; reason?: unknown } | null;
    if (body?.ok && typeof body.url === "string") return body.url;
    if (!body?.kind || !FINAL.has(body.kind) || res.status === 403) made.delete(key);
    throw new ShortLinkRefused(
      typeof body?.reason === "string" ? body.reason : "Couldn't make a short link just now. Send the long link instead.",
    );
  })();
  made.set(key, p);
  p.catch(() => {});
  return p;
}
