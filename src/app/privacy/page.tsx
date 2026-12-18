/**
 * `/privacy`: what Cozytopia keeps (almost nothing), where what you type goes,
 * and a few lines of terms. Linked from the Lobby, the Room and the Planning pad.
 */

import type { Metadata } from "next";
import Link from "next/link";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { REPO_URL } from "@/room/credits";
import { md } from "../docMarkdown";

export const metadata: Metadata = {
  title: "Privacy and terms · Cozytopia",
  description: "What Cozytopia keeps, where what you type goes, and the terms.",
};

const PRIVACY = `# Privacy and terms

Cozytopia is a free study room made by one person, Daniel Bank. There are no accounts and no ads.

## What stays on your device

Your Board, your plan, your room and your settings are saved in this browser only. I never see them unless you send them somewhere yourself, for example with **Copy for your AI** or a setup link. The exceptions are a painted room's picture and a short link you make to send a card, below.

## What goes to an AI

When you ask for a room, change one, or plan your work, what you type is sent to an AI model to write the answer, together with your stickies' text so it knows your Board. It goes through Vercel's AI Gateway to Google (Gemini, for rooms) or Anthropic (Claude, for planning), who handle it under their own policies. What you type also goes to Anthropic (Claude) to check that it's safe and kind before the answer comes back. **I don't keep what you type, or the AI's answers**, except in a short link you choose to make (below).

When a new room gets its own painted picture, a short description of the scene (never your stickies) goes to Anthropic (Claude) to plan the picture and to Black Forest Labs (FLUX) to paint it, and Claude looks at the picture to find its windows and lamps.

Please don't type your name, passwords or anything private.

## What I keep

For each AI request, a short usage record: which model answered, what kind of request it was (a room, a painted picture, a planning question, a song list), how long it took, how many tokens it used, whether it worked, and whether the answer came out right (a room that loads, a plan without a made-up date: yes or no, never what it said). If you tap 👎 on a room, the record also keeps that, and the reason you picked if you picked one (from a fixed list, never words you typed). It holds **no text you typed, no answer text and no IP address**. A random id groups one tab's or one plan's requests together; it isn't tied to you or your device.

These records are stored by [Arize](https://arize.com/privacy-policy/) for **up to 30 days**, so I can spot errors and slow or broken answers.

A painted room's picture is stored on Vercel, with where its windows and lamps are, under a long random link that only your room and the links you share know. It holds no words: not the scene you asked for, not your stickies. Each time the room is opened it's kept longer; about **30 to 60 days after it was last opened**, it's deleted. A monthly count of pictures painted is kept too, with nothing else in it.

When you send a card from Share, Copy link and the QR code make a **short link** (cozytopia.app/g/…). To make one, Cozytopia keeps the card on Vercel: the room, the stickies you ticked, as you wrote them, the words the room was asked for, and the link's words. **Anyone with the link can open it**, so don't put anything private in a card. Before it's kept, its words go to Anthropic (Claude) to check that it's not hateful, sexual, cruel or a scam. It can't be changed or deleted; like a painted picture, it's deleted about **30 to 60 days after it was last opened** (or made). A monthly count of short links is kept too. The long link Share gives when there's no short one is kept nowhere.

Vercel hosts the site. Like any web host it sees your IP address when your browser connects, and the site uses it briefly to limit how many requests one visitor can make. It isn't stored with anything else. When you ask the AI for something, Vercel's bot check ([BotID](https://vercel.com/docs/botid)) also looks at signals from your browser to tell a person from a script, so the site's AI can't be used by bots.

The weather in a room comes from Open-Meteo, for the room's place, never yours.

## Terms

- Cozytopia is free and provided as is, with no warranty. It may change or stop at any time.
- The AI can be wrong. Check dates and plans yourself, and ask a person you trust when something matters.
- Don't use it to make the AI write anything harmful, and don't try to overload or abuse the service.
- The code is open source under the MIT License: [${REPO_URL.replace("https://", "")}](${REPO_URL}).

Questions: open an issue on [GitHub](${REPO_URL}/issues).

_Last updated December 17, 2026._
`;

export default function PrivacyPage() {
  return (
    <main className="min-h-screen bg-[#120e0b] px-4 py-8 text-stone-900 sm:py-12">
      <article className="mx-auto max-w-3xl bg-[#fbf3d5] px-5 py-8 shadow-2xl sm:px-10">
        <Markdown remarkPlugins={[remarkGfm]} components={md}>
          {PRIVACY}
        </Markdown>
        <p className="mt-10 text-xs opacity-60">
          <Link className="underline" href="/">
            Back to Cozytopia
          </Link>
        </p>
      </article>
    </main>
  );
}
