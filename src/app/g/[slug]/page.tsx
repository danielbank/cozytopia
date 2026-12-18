/**
 * `/g/<slug>`: a short Room link. A kept one redirects to its long `/#s=…`
 * link, which the page opens as it opens any Room link (and then clears from
 * the address bar). One that's gone says so and offers the site.
 */

import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { openShortLink } from "@/share/server/shortLinks";
import { linkFor } from "@/share/snapshot";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "A card from a friend · Cozytopia",
  robots: { index: false, follow: false },
};

export default async function ShortLink({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const record = await openShortLink(slug).catch((e: unknown) => {
    console.warn(`[links] couldn't open a short link: ${(e as Error).name}`);
    return null;
  });
  if (record) redirect(await linkFor("/", record.snapshot));
  return (
    <main className="flex min-h-dvh items-center justify-center bg-stone-900 px-4 text-stone-900">
      <div className="max-w-sm -rotate-1 rounded-sm bg-[#fbefa0] p-6 shadow-xl">
        <h1 className="text-lg font-semibold">This card has gone</h1>
        <p className="mt-2 text-sm leading-relaxed">
          Cozytopia keeps a card for about two months after it was last opened, and this one isn&rsquo;t here any more. Ask whoever sent it for a new link.
        </p>
        <Link href="/" className="mt-4 inline-block text-sm font-semibold underline underline-offset-2">
          Open Cozytopia
        </Link>
      </div>
    </main>
  );
}
