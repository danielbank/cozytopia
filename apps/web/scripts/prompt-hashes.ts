/**
 * Writes what the server knows of the page's model calls, built from the room
 * library and the rooms in public/rooms as the page builds them:
 *
 * - src/app/api/generate/promptHashes.json: the hashes of the system prompts
 *   the page sends (a new room, a Patch, a Planning turn). The route answers
 *   only these on the server's key (see ../src/app/api/generate/prompts.ts).
 * - packages/room/src/roomSchema.json: the room language, so the route can check a
 *   reply (packages/room/src/validate.ts) without the client-only library.
 *
 *   npm run prompts   (also runs before `npm run build`)
 */

import { writeFileSync } from "node:fs";
import path from "node:path";
import { roomSchema, sitePromptHashes } from "../evals/sitePrompts";

// Paths below are from apps/web, wherever the script is run from.
const web = path.resolve(import.meta.dirname, "..");
const write = (file: string, value: unknown) => {
  const out = path.join(web, file);
  writeFileSync(out, JSON.stringify(value, null, 2) + "\n");
  console.log(`Wrote ${file}`);
};

write("src/app/api/generate/promptHashes.json", sitePromptHashes());
write("../../packages/room/src/roomSchema.json", roomSchema());
