/**
 * What the server knows of the page's model calls, built as the page builds
 * them: shared by scripts/prompt-hashes.ts (which writes them) and the tests
 * that check the committed files are current.
 */

import { promptHash, type PromptHashes } from "@/app/api/generate/prompts";
import { planningPrompt } from "@/planning/prompt";
import { roomLibrary } from "@/room/library";
import { roomSystems } from "./rooms";

export function sitePromptHashes(): PromptHashes {
  const room = roomSystems();
  return { room: [promptHash(room.full), promptHash(room.patch)], planning: [promptHash(planningPrompt())] };
}

/** The room language's JSON schema, as plain data (src/room/roomSchema.json). */
export const roomSchema = () => JSON.parse(JSON.stringify(roomLibrary.toJSONSchema())) as unknown;
