/**
 * The models the site runs at the gateway, shared by the route and the eval
 * suite (`npm run eval`), so the suite gates what production actually uses.
 */

import "server-only";

/**
 * The Check model (./check): one word on whether what someone typed is safe
 * and kind, read beside every room and Planning answer. Fast and cheap.
 */
export const CHECK_MODEL = "anthropic/claude-haiku-5.5";

/** The Room model: new rooms, Patches and the Setlist. */
export const GATEWAY_ROOM_MODEL = "google/gemini-3.1-flash-lite";

/**
 * The Planning model: Sonnet with low reasoning, the pick from
 * scripts/planning-run.ts (no invented dates in 18 sessions, where Flash Lite
 * invented them in half).
 */
export const PLANNING_DEFAULT = { model: "anthropic/claude-sonnet-5.5", reasoning: "low" } as const;

/**
 * The most a reply may write, in tokens (reasoning included), for every
 * purpose: a room, a Patch, a Planning turn or a Setlist batch. Well above
 * what they use (the room eval runs at the same cap); a ceiling on what one
 * request can cost, not a budget.
 */
export const MAX_OUTPUT_TOKENS = 8000;
