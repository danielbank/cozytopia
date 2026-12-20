/**
 * `/g/<slug>`: a short Room link. A kept one redirects to its long `/#s=…`
 * link, which the page opens as it opens any Room link (and then clears from
 * the address bar). One that's gone says so and offers the site; one the store
 * couldn't answer for says to try again.
 *
 * Each open costs Blob operations, and a quota gone over locks the store (every
 * Still with it), so a brake per visitor, as /api/stills has: it also keeps
 * anyone from walking the tails to read other people's cards.
 */

import type { Metadata } from "next";
import Link from "next/link";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { clientIp, createRateLimiter } from "@cozytopia/server/guard";
import { openShortLink, type ShortLinkRecord } from "@cozytopia/server/shortLinks";
import { isShortSlug } from "@cozytopia/room/share/shortLink";
import { linkFor } from "@cozytopia/room/share/snapshot";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "A card from a friend · Cozytopia",
  robots: { index: false, follow: false },
};

/** Cards one visitor may open in ten minutes: a family's worth, opened again and again. */
const limiter = createRateLimiter(40, 10 * 60_000);

type Outcome = "gone" | "busy" | "failed";

export default async function ShortLink({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const opened = await open(slug);
  if (typeof opened !== "string") redirect(await linkFor("/", opened.snapshot));
  return <Note outcome={opened} />;
}

/** The card a slug names, or why there isn't one to show. Only a slug that could be one reaches the store, or counts against the brake. */
async function open(slug: string): Promise<ShortLinkRecord | Outcome> {
  if (!isShortSlug(slug)) return "gone";
  if (!limiter.allow(clientIp(await headers()))) return "busy";
  try {
    return (await openShortLink(slug)) ?? "gone";
  } catch (e) {
    console.warn(`[links] couldn't open a short link: ${(e as Error).name}`);
    return "failed";
  }
}

const SAY: Record<Outcome, { title: string; text: string }> = {
  gone: {
    title: "This card has gone",
    text: "Cozytopia keeps a card for about two months after it was last opened, and this one isn’t here any more. Ask whoever sent it for a new link.",
  },
  busy: {
    title: "Too many cards at once",
    text: "This address has opened a lot of cards in the last few minutes. Wait a few minutes, then open the link again.",
  },
  failed: {
    title: "Couldn’t open this card just now",
    text: "Cozytopia couldn’t reach where it keeps cards. Open the link again in a minute.",
  },
};

function Note({ outcome }: { outcome: Outcome }) {
  const say = SAY[outcome];
  return (
    <main className="flex min-h-dvh items-center justify-center bg-stone-900 px-4 text-stone-900">
      <div className="max-w-sm -rotate-1 rounded-sm bg-[#fbefa0] p-6 shadow-xl">
        <h1 className="text-lg font-semibold">{say.title}</h1>
        <p className="mt-2 text-sm leading-relaxed">{say.text}</p>
        <Link href="/" className="mt-4 inline-block text-sm font-semibold underline underline-offset-2">
          Open Cozytopia
        </Link>
      </div>
    </main>
  );
}
