/**
 * Resting: the room's AI has hit a limit (the per-visitor rate limit, or the
 * week's budget) and will be back on its own. Pages say so plainly instead of
 * "something went wrong", so a student waits rather than retrying at once.
 */

/** What a client throws when the server answers 402 or 429. */
export const RESTING_ERROR = "Resting: the room's AI hit its limit (429).";

/** Whether a failure is a limit that lifts by itself, not a fault. */
export const isResting = (error: string | null | undefined) => /\b(402|429)\b|resting|budget|credit|quota|rate limit/i.test(error ?? "");

/** A failed response, as the error a client throws. */
export function failureMessage(status: number, body: string): string {
  if (status === 402 || status === 429) return RESTING_ERROR;
  let msg = body;
  try {
    msg = (JSON.parse(body) as { error?: string }).error ?? body;
  } catch {}
  return status === 401
    ? "No API key: set AI_GATEWAY_ROOM_API_KEY (or OPENAI_API_KEY) in .env and restart the dev server."
    : msg || `HTTP ${status}`;
}
