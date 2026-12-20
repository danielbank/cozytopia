import { after, NextRequest } from "next/server";
import { checkBotId } from "botid/server";
import { clientIp, createRateLimiter, sameOrigin } from "@cozytopia/server/guard";
import { errorKind, flushTraces, promptVersion, readSession, traceCall } from "@cozytopia/server/tracing";
import { MARK_PROMPT } from "@/scenes/marking";
import { VERIFY_PROMPT } from "@/scenes/check";
import { PLATE_MODEL } from "@/scenes/gateway";
import { paint } from "@/scenes/paint";
import { briefPrompt } from "@/scenes/prompts";
import { paintsAllowed, type StillRecord } from "@cozytopia/server/store";
import { storeStill } from "@/scenes/storeStill";

/**
 * Paints a Generated Still from Scene words: brief → plate → Marking → check
 * (with its retry ladder, src/scenes/paint) → Blob (src/scenes/storeStill).
 *
 * POST { words, session? } answers JSON with an `outcome`:
 * - "painted" (200): `id` and the Still's record (`still`);
 * - "refused" (200): the words aren't for a teen; nothing was painted;
 * - "fallback" (200, or 500 on an error): the ladder gave up or the plate was
 *   unsuitable; the Room keeps its bundled Still;
 * - "resting" (429): this visitor's paints, the paint key's budget or the
 *   store's quota guard are spent for now.
 *
 * Only on the server's own gateway key (no bring-your-own-key), so only this
 * site's pages, a browser (BotID), and 30 paints an hour per IP. The words are
 * never stored, logged or traced: the span holds only how the paint went.
 */

/** The full ladder is ~60–70 s; this stops a stalled upstream from holding the function. */
export const maxDuration = 150;

const GATEWAY = "https://ai-gateway.vercel.sh/v1";

/** Scene words are the Room model's short description of a room, not a whole request. */
export const MAX_WORDS_CHARS = 300;

/** Per visitor (one IP, so a classroom shares it): a brake, not a cap. The paint key's budget is the hard stop. */
const limiter = createRateLimiter(30, 60 * 60_000);

/** AI_GATEWAY_PAINT_API_KEY (its own $10/week budget, so paints can't put Rooms into Resting); else the rooms' key. */
const paintKey = () => process.env.AI_GATEWAY_PAINT_API_KEY || process.env.AI_GATEWAY_ROOM_API_KEY || process.env.AI_GATEWAY_API_KEY;

type Body =
  { outcome: "painted"; id: string; still: StillRecord } | { outcome: "refused" } | { outcome: "fallback" } | { outcome: "resting" };

const reply = (body: Body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
const refuse = (status: number, error: string) =>
  new Response(JSON.stringify({ error }), { status, headers: { "Content-Type": "application/json" } });

const VERSION = promptVersion([briefPrompt(""), MARK_PROMPT, VERIFY_PROMPT].join("\n"));

export async function POST(req: NextRequest) {
  if (!sameOrigin(req.headers)) return refuse(403, "The painter only answers Cozytopia's own pages.");
  if (process.env.VERCEL) {
    const bot = await checkBotId();
    if (bot.isBot && !bot.isVerifiedBot) return refuse(403, "The painter only answers Cozytopia's own pages.");
  }
  const apiKey = paintKey();
  if (!apiKey) return refuse(503, "Painting isn't set up on this server.");

  let raw: { words?: unknown; session?: unknown };
  try {
    raw = (await req.json()) as typeof raw;
  } catch {
    return refuse(400, "Send JSON: { words }.");
  }
  const words = typeof raw.words === "string" ? raw.words.trim() : "";
  if (!words) return refuse(400, "Missing words.");
  if (words.length > MAX_WORDS_CHARS) return refuse(413, "Those Scene words are too long.");

  if (!limiter.allow(clientIp(req.headers))) return reply({ outcome: "resting" }, 429);
  if (!(await paintsAllowed())) {
    console.warn("[paint] The Still store is at 80% of a quota: new paints are resting.");
    return reply({ outcome: "resting" }, 429);
  }

  const span = traceCall({
    purpose: "paint",
    model: PLATE_MODEL,
    reasoning: "",
    promptVersion: VERSION,
    session: readSession(raw.session),
  });
  after(() => flushTraces());
  const started = performance.now();
  try {
    const r = await paint({ apiKey, baseURL: GATEWAY }, words, req.signal);
    const outcome: Record<string, string | number | boolean | string[]> = { result: r.kind, steps: r.steps, rungs: r.steps.length };
    if (r.kind === "fallback") outcome.reason = r.reason;
    if (r.kind === "painted") {
      outcome.slips = r.findings.filter((f) => f.fix === "slip").map((f) => f.kind);
      outcome.band = r.band;
    }
    span.end({ status: "ok", firstTextMs: performance.now() - started, outputChars: 0, cost: r.cost, outcome });
    if (r.kind === "refused") return reply({ outcome: "refused" });
    if (r.kind === "fallback") return reply({ outcome: "fallback" });
    // Checked again: another paint may have reached the guard meanwhile.
    if (!(await paintsAllowed())) return reply({ outcome: "resting" }, 429);
    const { id, record } = await storeStill(r.plate, r.marking, r.brief.stars);
    return reply({ outcome: "painted", id, still: record });
  } catch (err) {
    const aborted = req.signal.aborted;
    span.end({
      status: aborted ? "aborted" : "error",
      firstTextMs: performance.now() - started,
      outputChars: 0,
      errorKind: errorKind(err),
    });
    if (aborted) return reply({ outcome: "fallback" }, 499);
    const status = (err as { status?: unknown }).status;
    // The paint key's budget or the gateway's rate limit.
    if (status === 402 || status === 429) return reply({ outcome: "resting" }, 429);
    console.error(`[paint] ${errorKind(err)}`);
    return reply({ outcome: "fallback" }, 500);
  }
}
