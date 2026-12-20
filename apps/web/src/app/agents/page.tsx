/**
 * `/agents`: how an AI reads and writes a Cozytopia Snapshot, rendered for
 * people. The same text is served plain at `/agents.md` and `/llms.txt`.
 */

import type { Metadata } from "next";
import { headers } from "next/headers";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { agentsDoc } from "@cozytopia/room/share/agentsDoc";
import { md } from "../docMarkdown";
import { originOf } from "@cozytopia/room/share/origin";

export const metadata: Metadata = {
  title: "Cozytopia for AIs",
  description: "How an AI keeps a student's Cozytopia room and plan, and writes a setup link that opens it again.",
  alternates: { types: { "text/markdown": "/agents.md" } },
};

export default async function AgentsPage() {
  const doc = agentsDoc(originOf(await headers()));
  return (
    <main className="min-h-screen bg-[#120e0b] px-4 py-8 text-stone-900 sm:py-12">
      <article className="mx-auto max-w-3xl bg-[#fbf3d5] px-5 py-8 shadow-2xl sm:px-10">
        <Markdown remarkPlugins={[remarkGfm]} components={md}>
          {doc}
        </Markdown>
        <p className="mt-10 text-xs opacity-60">
          Plain text:{" "}
          <a className="underline" href="/agents.md">
            /agents.md
          </a>{" "}
          ·{" "}
          <a className="underline" href="/llms.txt">
            /llms.txt
          </a>
        </p>
      </article>
    </main>
  );
}
