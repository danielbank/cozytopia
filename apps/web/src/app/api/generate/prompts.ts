/**
 * The system prompts the server's own key answers: the site's new-room and
 * Patch prompts, and the Planning prompt, by hash. The page builds them (the
 * room library lives on the client), so the route can't; instead
 * `npm run prompts` (run before every build) builds them the same way and
 * writes their hashes to promptHashes.json. Without this, anyone could send
 * their own system prompt and use the site as a free general-purpose model.
 */

import { createHash } from "node:crypto";
import hashes from "./promptHashes.json";

export type PromptHashes = { room: string[]; planning: string[] };

/** A system prompt's full sha256, hex. */
export const promptHash = (systemPrompt: string) => createHash("sha256").update(systemPrompt).digest("hex");

/** Whether `systemPrompt` is one of the site's own for this purpose. */
export function isSitePrompt(purpose: "room" | "planning", systemPrompt: string, known: PromptHashes = hashes): boolean {
  return known[purpose].includes(promptHash(systemPrompt));
}
