/**
 * Writes src/app/api/generate/promptHashes.json: the hashes of the system
 * prompts the page sends (a new room, a Patch, a Planning turn), built from
 * the room library and the rooms in public/rooms, as the page builds them.
 * The route answers only these on the server's key (see ../src/app/api/generate/prompts.ts).
 *
 *   npm run prompts   (also runs before `npm run build`)
 */

import { writeFileSync } from "node:fs";
import path from "node:path";
import { sitePromptHashes } from "../evals/sitePrompts";

const out = path.join(process.cwd(), "src/app/api/generate/promptHashes.json");
writeFileSync(out, JSON.stringify(sitePromptHashes(), null, 2) + "\n");
console.log(`Wrote ${path.relative(process.cwd(), out)}`);
