import { GATEWAY_ROOM_MODEL, MAX_OUTPUT_TOKENS, PLANNING_DEFAULT } from "@cozytopia/server/models";
import { after, NextRequest } from "next/server";
import { checkBotId } from "botid/server";
import OpenAI from "openai";
import {
  MAX_CONVERSATION_CHARS,
  MAX_PROMPT_CHARS,
  MAX_SYSTEM_PROMPT_CHARS,
  clientIp,
  createRateLimiter,
  roomGatewayKey,
  sameOrigin,
} from "@cozytopia/server/guard";
import { isSitePrompt } from "./prompts";
import { checkClient, checkWords, REFUSALS, textToCheck, type Verdict } from "@cozytopia/server/check";
import { planningOutcome, roomOutcome, type Outcome } from "./outcome";
import { errorKind, flushTraces, promptVersion, readSession, traceCall, type CallInfo } from "@cozytopia/server/tracing";
import { writeSheets } from "./setlist";
import { SPAN_HEADER } from "@cozytopia/room/feedback";

const MAX_API_KEY_LENGTH = 512;

const GATEWAY = "https://ai-gateway.vercel.sh/v1";

/**
 * The longest a reply may run, in seconds. A room or a Planning turn takes
 * well under this; the cap only stops a stalled upstream from holding the
 * function (and its memory) open until the platform's own five-minute limit.
 */
export const maxDuration = 90;

/**
 * Where requests go: OPENAI_BASE_URL when set; else the AI Gateway when the
 * server's own gateway key is the one in use; else straight to OpenAI.
 */
const baseUrlFor = (usingServerGatewayKey: boolean) => process.env.OPENAI_BASE_URL || (usingServerGatewayKey ? GATEWAY : undefined);

/**
 * The model: OPENAI_MODEL when set; an OpenAI model id when requests go
 * straight to OpenAI; otherwise (the gateway, or a proxy such as LiteLLM) the
 * pick from scripts/model-eval.ts.
 */
const modelFor = (baseURL: string | undefined) => process.env.OPENAI_MODEL || (baseURL ? GATEWAY_ROOM_MODEL : "gpt-5.4-mini");

const REASONING = new Set(["none", "minimal", "low", "medium", "high"]);
/** PLANNING_REASONING, if it's an effort the API knows; "" when unset. */
const reasoningEnv = () => {
  const r = process.env.PLANNING_REASONING?.trim().toLowerCase() ?? "";
  if (r && !REASONING.has(r)) console.warn(`[generate] PLANNING_REASONING=${r} isn't one of ${[...REASONING].join(", ")}; sending none.`);
  return REASONING.has(r) ? r : "";
};

/**
 * The Planning session's model and reasoning effort (sent as
 * reasoning_effort; nothing when ""): PLANNING_MODEL (with PLANNING_REASONING)
 * when set; else at the gateway the default above (OPENAI_MODEL is the
 * rooms' model and doesn't move it); else the room model.
 */
function planningFor(baseURL: string | undefined): { model: string; reasoning: string } {
  if (process.env.PLANNING_MODEL) return { model: process.env.PLANNING_MODEL, reasoning: reasoningEnv() };
  if (baseURL && /ai-gateway\.vercel\.sh/.test(baseURL)) {
    return { model: PLANNING_DEFAULT.model, reasoning: reasoningEnv() || PLANNING_DEFAULT.reasoning };
  }
  return { model: modelFor(baseURL), reasoning: reasoningEnv() };
}

/** Per visitor, on the server's own key (see ./guard). */
const limiter = createRateLimiter();

const json = (status: number, error: string) =>
  new Response(JSON.stringify({ error }), { status, headers: { "Content-Type": "application/json" } });

const MAX_MESSAGES = 40;
const MAX_MESSAGE_CHARS = 12_000;

type ChatMessage = { role: "user" | "assistant"; content: string };

/** A conversation from the client (the Planning pad keeps it; nothing is stored here), or null if it's malformed or too long. */
function readMessages(raw: unknown): ChatMessage[] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_MESSAGES) return null;
  const out: ChatMessage[] = [];
  let total = 0;
  for (const m of raw) {
    const r = m as { role?: unknown; content?: unknown } | null;
    if (!r || (r.role !== "user" && r.role !== "assistant") || typeof r.content !== "string" || r.content.length > MAX_MESSAGE_CHARS)
      return null;
    total += r.content.length;
    if (total > MAX_CONVERSATION_CHARS) return null;
    out.push({ role: r.role, content: r.content });
  }
  return out[out.length - 1]!.role === "user" ? out : null;
}

/** A string field from the body, or undefined if it's missing or not a string. */
const text = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);

function bearerApiKey(req: NextRequest): string | null {
  const raw = req.headers.get("authorization");
  if (!raw) return null;
  const m = /^Bearer\s+(.+)$/i.exec(raw.trim());
  const key = m?.[1]?.trim();
  if (!key || key.length > MAX_API_KEY_LENGTH) return null;
  return key;
}

/**
 * The server's own key for local demos: OPENAI_API_KEY, or the rooms' gateway key (roomGatewayKey)
 * (which sends requests through the gateway unless OPENAI_BASE_URL says otherwise).
 */
function serverApiKey(): { key: string; gateway: boolean } | null {
  const atGateway = /ai-gateway\.vercel\.sh/.test(process.env.OPENAI_BASE_URL ?? "");
  const gatewayKey = roomGatewayKey();
  if (atGateway && gatewayKey) return { key: gatewayKey, gateway: true };
  if (process.env.OPENAI_API_KEY) return { key: process.env.OPENAI_API_KEY, gateway: false };
  if (gatewayKey) return { key: gatewayKey, gateway: true };
  return null;
}

/**
 * The key a Planning turn spends on the server's gateway key:
 * AI_GATEWAY_PLANNING_API_KEY when set, a gateway key with its own (small)
 * budget, so Planning, the costly model, can never use up the rooms' budget.
 */
const planningKey = (server: { key: string; gateway: boolean }) =>
  (server.gateway && process.env.AI_GATEWAY_PLANNING_API_KEY) || server.key;

/** How a finished reply came out, for its span; a check that throws is recorded as such, never fails the reply. */
function outcomeOf(planning: boolean, history: ChatMessage[] | null, prompt: string | undefined, reply: string): Outcome {
  try {
    return planning ? planningOutcome(history ?? [], reply) : roomOutcome(prompt ?? "", reply);
  } catch {
    return { check: "threw" };
  }
}

/** A reply's token counts (and the gateway's cost, when it reports one) for its trace. */
function usageOf(usage: OpenAI.CompletionUsage | null | undefined): {
  promptTokens?: number;
  completionTokens?: number;
  cachedTokens?: number;
  cost?: number;
} {
  if (!usage) return {};
  const cost = (usage as { cost?: unknown }).cost;
  return {
    promptTokens: usage.prompt_tokens,
    completionTokens: usage.completion_tokens,
    cachedTokens: usage.prompt_tokens_details?.cached_tokens ?? undefined,
    ...(typeof cost === "number" ? { cost } : {}),
  };
}

/**
 * Streams the model's OpenUI Lang output as raw text deltas. The client feeds
 * the accumulating text into OpenUI's <Renderer>, so the control layout appears as it streams.
 *
 * Expects `Authorization: Bearer <api_key>` on each request (an OpenAI key,
 * or the gateway's when OPENAI_BASE_URL points at one). The key is
 * not persisted server-side. Without one, falls back to the server's own
 * key (see `serverApiKey`), which is how the deployed site runs: the page
 * never sends a key. So on that key the route only answers pages of this
 * site, a fair number of times per visitor, with the site's own system
 * prompts (./prompts) and requests the size the page sends (./guard), and
 * every reply has a token ceiling (MAX_OUTPUT_TOKENS).
 */
export async function POST(req: NextRequest) {
  let onServerKey = false;
  try {
    if (!sameOrigin(req.headers)) return json(403, "The room's AI only answers Cozytopia's own pages.");
    const bearer = bearerApiKey(req);
    const server = bearer ? null : serverApiKey();
    onServerKey = !!server;
    // On the server's key, BotID (initBotId in src/instrumentation-client.ts)
    // must see a browser, or a verified bot such as a signed AI agent. Only on
    // Vercel, where it runs; a visitor's own key spends their own money.
    if (server && process.env.VERCEL) {
      const bot = await checkBotId();
      if (bot.isBot && !bot.isVerifiedBot) return json(403, "The room's AI only answers Cozytopia's own pages.");
    }
    // 429 reads as "resting" in the page and to window.cozytopia (see room/resting).
    if (server && !limiter.allow(clientIp(req.headers)))
      return json(429, "Resting: too many requests for now. Try again in a few minutes.");
    const apiKey = bearer ?? server?.key;
    const baseURL = baseUrlFor(server?.gateway ?? false);
    if (!apiKey) {
      return new Response(
        JSON.stringify({
          error: "Missing API key. Send Authorization: Bearer <your API key>.",
        }),
        { status: 401, headers: { "Content-Type": "application/json" } },
      );
    }

    const body = (await req.json()) as {
      systemPrompt?: unknown;
      /** A single request (rooms). */
      prompt?: unknown;
      /** Or a whole conversation, oldest first, ending with the user's turn (the Planning session). */
      messages?: unknown;
      purpose?: "room" | "planning" | "setlist";
      /** The Setlist's room (purpose "setlist"): the server writes the prompt. */
      room?: unknown;
      /** The page's random id for this Planning session or Room tab (traces group by it). */
      session?: unknown;
    };
    const planning = body.purpose === "planning";
    const client = new OpenAI({ apiKey: planning && server ? planningKey(server) : apiKey, baseURL });
    // Content-free traces (./tracing), on the server's own key only: a visitor's own key is never traced.
    const traced = !!server;
    const session = traced ? readSession(body.session) : null;
    if (traced) after(() => flushTraces());
    // The Setlist: five Song sheets as JSON, on the room model, under the same guards.
    if (body.purpose === "setlist") {
      const model = modelFor(baseURL);
      const result = await writeSheets(async (system, user) => {
        const span = traced ? traceCall({ purpose: "setlist", model, reasoning: "", promptVersion: promptVersion(system), session }) : null;
        const started = performance.now();
        let completion: OpenAI.Chat.Completions.ChatCompletion;
        try {
          completion = await client.chat.completions.create(
            {
              model,
              max_completion_tokens: MAX_OUTPUT_TOKENS,
              messages: [
                { role: "system", content: system },
                { role: "user", content: user },
              ],
            },
            { signal: req.signal },
          );
        } catch (err) {
          span?.end({ status: req.signal.aborted ? "aborted" : "error", outputChars: 0, errorKind: errorKind(err) });
          throw err;
        }
        const text = completion.choices[0]?.message?.content ?? "";
        span?.end({
          status: "ok",
          servedModel: completion.model,
          firstTextMs: performance.now() - started,
          outputChars: text.length,
          finishReason: completion.choices[0]?.finish_reason ?? undefined,
          ...usageOf(completion.usage),
        });
        if (completion.usage && process.env.NODE_ENV !== "production") {
          console.info(`[generate] setlist ${model}: ${completion.usage.prompt_tokens} in, ${completion.usage.completion_tokens} out`);
        }
        return text;
      }, body.room);
      if (!result.ok) return json(result.status, result.error);
      return new Response(JSON.stringify({ sheets: result.sheets }), {
        headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
      });
    }
    const systemPrompt = text(body.systemPrompt);
    const prompt = text(body.prompt);
    const history = body.messages === undefined ? null : readMessages(body.messages);
    if ((systemPrompt?.length ?? 0) > MAX_SYSTEM_PROMPT_CHARS || (prompt?.length ?? 0) > MAX_PROMPT_CHARS) {
      return json(413, "That request is too long.");
    }

    if (!systemPrompt || (!prompt && !history)) {
      return new Response(JSON.stringify({ error: "Missing systemPrompt, or a prompt or messages" }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }

    // On the server's key, only the site's own prompts (./prompts): it isn't a
    // general-purpose model for anyone who sends one. In development the
    // prompts change as rooms are added, so a stale list only warns there.
    if (server && !isSitePrompt(planning ? "planning" : "room", systemPrompt)) {
      if (process.env.NODE_ENV === "production") return json(403, "The room's AI only answers Cozytopia's own prompts.");
      console.warn("[generate] This system prompt isn't in promptHashes.json; production would refuse it. Run npm run prompts.");
    }
    // On the server's key, the check (./check) reads everything sent besides the
    // system prompt, beside the answer's own call: the answer only reaches the page once it says ok.
    const checker = server ? checkClient(roomGatewayKey()) : null;
    if (server && !checker && process.env.NODE_ENV !== "production")
      console.warn("[generate] No gateway key, so requests aren't checked (./check).");
    const checking: Promise<Verdict | "unchecked"> | null = checker
      ? checkWords(checker, textToCheck(prompt, history), { signal: req.signal, session, traced })
      : null;
    const { model, reasoning } = planning ? planningFor(baseURL) : { model: modelFor(baseURL), reasoning: "" };
    // Planning resends the whole conversation every turn: at the gateway, cache it.
    // `caching: "auto"` puts Anthropic's cache markers on the prefix (91% of input
    // read from cache, a session's cost down about 60%, in scripts/planning-run.ts).
    // A gateway extension field, so never sent straight to OpenAI.
    const cache = planning && !!baseURL && /ai-gateway\.vercel\.sh/.test(baseURL);
    const call: CallInfo = {
      purpose: planning ? "planning" : "room",
      model,
      reasoning,
      promptVersion: promptVersion(systemPrompt),
      session,
    };
    const span = traced ? traceCall(call) : null;
    const started = performance.now();
    let completion;
    try {
      completion = await client.chat.completions.create(
        {
          model,
          max_completion_tokens: MAX_OUTPUT_TOKENS,
          ...(reasoning ? { reasoning_effort: reasoning as "low" } : {}),
          ...(cache ? { providerOptions: { gateway: { caching: "auto" } } } : {}),
          stream: true,
          stream_options: { include_usage: true },
          messages: [{ role: "system", content: systemPrompt }, ...(history ?? [{ role: "user" as const, content: prompt! }])],
        },
        { signal: req.signal },
      );
    } catch (err) {
      span?.end({ status: req.signal.aborted ? "aborted" : "error", outputChars: 0, errorKind: errorKind(err) });
      throw err;
    }

    const verdict = checking ? await checking : "unchecked";
    if (verdict !== "ok" && verdict !== "unchecked") {
      completion.controller.abort();
      span?.end({ status: "aborted", outputChars: 0, outcome: { check: verdict } });
      return json(422, REFUSALS[verdict]);
    }

    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        // What the span records: sizes, timings and counts, never the text.
        let outputChars = 0;
        let firstTextMs: number | undefined;
        let servedModel: string | undefined;
        let finishReason: string | undefined;
        let usage: ReturnType<typeof usageOf> = {};
        // Kept only to check how the reply came out (./outcome), then dropped.
        let reply = "";
        try {
          for await (const chunk of completion) {
            const delta = chunk.choices[0]?.delta?.content ?? "";
            if (delta) {
              controller.enqueue(encoder.encode(delta));
              outputChars += delta.length;
              if (span) reply += delta;
              firstTextMs ??= performance.now() - started;
            }
            servedModel ??= chunk.model || undefined;
            finishReason = chunk.choices[0]?.finish_reason ?? finishReason;
            if (chunk.usage) usage = usageOf(chunk.usage);
            // Token counts, for working out what a session costs (the server's log only).
            if (chunk.usage && process.env.NODE_ENV !== "production") {
              const cached = chunk.usage.prompt_tokens_details?.cached_tokens;
              console.info(
                `[generate] ${body.purpose ?? "room"} ${model}: ${chunk.usage.prompt_tokens} in${cached ? ` (${cached} cached)` : ""}, ${chunk.usage.completion_tokens} out`,
              );
            }
          }
        } catch (err) {
          const aborted = req.signal.aborted || completion.controller.signal.aborted;
          span?.end({
            status: aborted ? "aborted" : "error",
            servedModel,
            firstTextMs,
            outputChars,
            finishReason,
            ...usage,
            errorKind: errorKind(err),
          });
          // The visitor left (or cancel() below ran): nothing is listening.
          if (aborted) return;
          controller.error(err);
          return;
        }
        controller.close();
        if (span)
          span.end({
            status: "ok",
            servedModel,
            firstTextMs,
            outputChars,
            finishReason,
            ...usage,
            outcome: outcomeOf(planning, history, prompt, reply),
          });
      },
      // The visitor closed the tab or stopped the room: stop the model too,
      // so the function isn't kept open (and billed) for a reply no one reads.
      cancel() {
        completion.controller.abort();
      },
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        // The reply's span, so the student's 👎 can rate it (/api/feedback).
        ...(span?.spanId ? { [SPAN_HEADER]: span.spanId } : {}),
      },
    });
  } catch (err) {
    console.error(err);
    // The gateway's budget or rate limit: the page shows "resting" (room/resting).
    const status = (err as { status?: unknown }).status;
    if (status === 402 || status === 429) return json(status, "Resting: the room's AI hit its limit.");
    // A visitor's own key gets the upstream message (a bad key, a model their account lacks);
    // on the server's key, a plain one, so upstream details stay in the server's log.
    const message = !onServerKey && err instanceof Error ? err.message : "The room's AI had a problem. Try again in a moment.";
    return json(500, message);
  }
}
