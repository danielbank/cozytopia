/**
 * The models the site runs at the gateway, shared by the route and the eval
 * suite (`npm run eval`), so the suite gates what production actually uses.
 */

/** The Room model: new rooms, Patches and the Setlist. */
export const GATEWAY_ROOM_MODEL = "google/gemini-3.1-flash-lite";

/**
 * The Planning model: Sonnet with low reasoning, the pick from
 * scripts/planning-run.ts (no invented dates in 18 sessions, where Flash Lite
 * invented them in half).
 */
export const PLANNING_DEFAULT = { model: "anthropic/claude-sonnet-5.5", reasoning: "low" } as const;
