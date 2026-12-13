/**
 * What Share copies. "Copy for your AI" is a ready-to-paste message: what
 * this is, what to do with it, the setup link, the Snapshot as readable JSON
 * (so an AI that can't run code can still read and edit the plan), and where
 * to learn the rest. "Send the room to a friend" is a Room link, never the Board.
 *
 * Pure: the page passes in the links and the Snapshot.
 */

import type { Snapshot } from "./snapshot";

export function aiMessage({ link, snapshot, agents }: { link: string; snapshot: Snapshot; agents: string }): string {
  return `This is my Cozytopia study room: a cozy room with music, and my study plan on sticky notes.

Please keep this whole message. Whenever I ask for my room back, give me the link below, and I'll open it in my browser. You can also help me with my plan: read it in the JSON below, change it with me, and give me a new link. Always answer with a link I can open, not just the JSON.

My room and plan: ${link}

How Cozytopia works, and how to write a new link for me: ${agents}

The same room and plan, readable:

\`\`\`json
${JSON.stringify(snapshot, null, 2)}
\`\`\`
`;
}

export function friendMessage({ link, title }: { link: string; title: string }): string {
  return `Come study with me in Cozytopia: ${title}
${link}`;
}
