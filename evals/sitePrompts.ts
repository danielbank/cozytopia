/**
 * The hashes of the system prompts the page sends, built as the page builds
 * them: shared by scripts/prompt-hashes.ts (which writes them) and the test
 * that checks the committed file is current.
 */

import { promptHash, type PromptHashes } from "@/app/api/generate/prompts";
import { planningPrompt } from "@/planning/prompt";
import { roomSystems } from "./rooms";

export function sitePromptHashes(): PromptHashes {
  const room = roomSystems();
  return { room: [promptHash(room.full), promptHash(room.patch)], planning: [promptHash(planningPrompt())] };
}
