import { after, NextRequest } from "next/server";
import { checkBotId } from "botid/server";
import { annotateSpans, createClient } from "@arizeai/ax-client";
import { clientIp, createRateLimiter, sameOrigin } from "@cozytopia/server/guard";
import { arizeProject } from "@cozytopia/server/tracing";
import { FEEDBACK_ANNOTATION, isFeedbackLabel, isSpanId, type FeedbackLabel } from "@cozytopia/room/feedback";

/**
 * A student's 👎 on a reply: POST { span, label } writes `label` (a 👎, a
 * reason, or "taken-back") onto that reply's span in Arize, as the
 * "student-feedback" annotation (scripts/arize-feedback-config.ts). A later
 * label for the same span overwrites it. Content-free: a span id and one of
 * a fixed set of labels, nothing typed.
 *
 * Answers 202 at once and writes after the response. A reply's span reaches
 * Arize a few seconds after the reply ends, so a 👎 tapped straight away is
 * retried while Arize hasn't seen it yet. Only this site's pages, a browser
 * (BotID, on Vercel), and a fair number of votes per visitor.
 */

export const maxDuration = 60;

/** Per visitor (one IP, so a classroom shares it): generous, since a vote can change a few times. */
const limiter = createRateLimiter(120, 10 * 60_000);

/** Tries while Arize hasn't stored the span yet, this far apart. */
const RETRY_MS = [0, 3_000, 8_000, 20_000];

const answer = (status: number, error?: string) =>
  new Response(error ? JSON.stringify({ error }) : null, { status, headers: error ? { "Content-Type": "application/json" } : {} });

export async function POST(req: NextRequest) {
  if (!sameOrigin(req.headers)) return answer(403, "Feedback only comes from Cozytopia's own pages.");
  if (process.env.VERCEL) {
    const bot = await checkBotId();
    if (bot.isBot && !bot.isVerifiedBot) return answer(403, "Feedback only comes from Cozytopia's own pages.");
  }
  const space = process.env.ARIZE_SPACE_ID;
  const apiKey = process.env.ARIZE_API_KEY;
  // No tracing, no spans to rate: the page only offers 👎 on a reply that named its span.
  if (!space || !apiKey) return answer(503, "Feedback isn't set up on this server.");
  if (!limiter.allow(clientIp(req.headers))) return answer(429, "Too many votes for now.");

  let body: { span?: unknown; label?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return answer(400, "Send JSON: { span, label }.");
  }
  if (!isSpanId(body.span) || !isFeedbackLabel(body.label)) return answer(400, "Send a span id and a feedback label.");
  const span = body.span;
  const label = body.label;
  after(() => annotate({ space, apiKey, span, label }));
  return answer(202);
}

async function annotate({ space, apiKey, span, label }: { space: string; apiKey: string; span: string; label: FeedbackLabel }) {
  const client = createClient({ apiKey });
  for (const wait of RETRY_MS) {
    if (wait) await new Promise((r) => setTimeout(r, wait));
    try {
      await annotateSpans({
        client,
        space,
        project: arizeProject(),
        annotations: [{ recordId: span, values: [{ name: FEEDBACK_ANNOTATION, label }] }],
      });
      return;
    } catch (err) {
      // 404: Arize hasn't stored the span yet. Anything else won't get better by waiting.
      if ((err as { statusCode?: number }).statusCode !== 404) {
        console.warn(`[feedback] Couldn't record a vote (${(err as { statusCode?: number }).statusCode ?? (err as Error).name}).`);
        return;
      }
    }
  }
  console.warn("[feedback] A vote's span never reached Arize; dropped.");
}
