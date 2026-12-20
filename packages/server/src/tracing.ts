/**
 * Content-free traces of the room's model calls, sent to Arize as
 * OpenInference LLM spans. A span says which model answered, for what
 * (a room, a Planning turn, a setlist), how fast, how many tokens and how it
 * ended. It never holds the prompt, the conversation, the Board or the reply,
 * and no IP: what people type isn't kept (see /privacy).
 *
 * Off unless ARIZE_SPACE_ID and ARIZE_API_KEY are set. Requests on a visitor's
 * own key are never traced (the route doesn't call this for them).
 */

import "server-only";
import { createHash } from "node:crypto";
import { SpanStatusCode, type Attributes } from "@opentelemetry/api";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-proto";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { SimpleSpanProcessor, TracerProvider } from "@opentelemetry/sdk-trace";

/** The Arize project the spans go to (and /api/feedback annotates in). */
export const arizeProject = () => process.env.ARIZE_PROJECT || "cozytopia";

type Purpose = "room" | "planning" | "setlist" | "paint" | "check";

/** What a call is, known before it starts. */
export interface CallInfo {
  purpose: Purpose;
  /** The model asked for. */
  model: string;
  /** The reasoning effort sent, or "" for none. */
  reasoning: string;
  /** Which system prompt: see `promptVersion`. */
  promptVersion: string;
  /** The page's random id for a Planning session or a Room tab, or null. */
  session: string | null;
}

/** How a call went. Counts and timings only. */
export interface CallResult {
  status: "ok" | "error" | "aborted";
  /** The model that actually answered (the gateway reports it), if known. */
  servedModel?: string;
  /** Milliseconds from the request to the first text. */
  firstTextMs?: number;
  /** Characters of reply sent on: its size, not its text. */
  outputChars: number;
  finishReason?: string;
  promptTokens?: number;
  completionTokens?: number;
  cachedTokens?: number;
  /** USD, when the gateway reports it. */
  cost?: number;
  /** The error's class (e.g. "APIError 429"), never its message. */
  errorKind?: string;
  /** How the finished reply came out (./outcome): flags, counts and kinds only. */
  outcome?: Record<string, boolean | number | string | string[]>;
}

/**
 * The system prompt's version: the deploy's commit and a hash of the prompt,
 * so a failure can be matched to the exact prompt without storing it.
 */
export function promptVersion(systemPrompt: string, commit = process.env.VERCEL_GIT_COMMIT_SHA): string {
  const hash = createHash("sha256").update(systemPrompt).digest("hex").slice(0, 10);
  return `${(commit || "dev").slice(0, 7)}-${hash}`;
}

/** A session id from the page, if it's the random kind we expect; anything else is dropped. */
export function readSession(raw: unknown): string | null {
  return typeof raw === "string" && /^[A-Za-z0-9_-]{8,64}$/.test(raw) ? raw : null;
}

/** The span's attributes, in OpenInference's names. Nothing here is text anyone typed. */
export function spanAttributes(call: CallInfo, result: CallResult): Attributes {
  const a: Attributes = {
    "openinference.span.kind": "LLM",
    "llm.system": "vercel-ai-gateway",
    "llm.model_name": result.servedModel || call.model,
    "llm.invocation_parameters": JSON.stringify(call.reasoning ? { reasoning_effort: call.reasoning } : {}),
    metadata: JSON.stringify({
      purpose: call.purpose,
      requested_model: call.model,
      prompt_version: call.promptVersion,
      status: result.status,
      output_chars: result.outputChars,
      ...(result.firstTextMs !== undefined ? { first_text_ms: Math.round(result.firstTextMs) } : {}),
      ...(result.finishReason ? { finish_reason: result.finishReason } : {}),
      ...(result.errorKind ? { error_kind: result.errorKind } : {}),
      ...result.outcome,
    }),
    "tag.tags": [call.purpose],
  };
  if (call.session) a["session.id"] = call.session;
  if (result.promptTokens !== undefined) a["llm.token_count.prompt"] = result.promptTokens;
  if (result.completionTokens !== undefined) a["llm.token_count.completion"] = result.completionTokens;
  if (result.promptTokens !== undefined && result.completionTokens !== undefined) {
    a["llm.token_count.total"] = result.promptTokens + result.completionTokens;
  }
  if (result.cachedTokens) a["llm.token_count.prompt_details.cache_read"] = result.cachedTokens;
  if (result.cost !== undefined) a["llm.cost.total"] = result.cost;
  return a;
}

/** The error's kind for a span: its class and status code, never the message (it can quote input). */
export function errorKind(err: unknown): string {
  if (!(err instanceof Error)) return "unknown";
  const status = (err as { status?: unknown }).status;
  return typeof status === "number" ? `${err.name} ${status}` : err.name;
}

const space = process.env.ARIZE_SPACE_ID;
const key = process.env.ARIZE_API_KEY;

// Our own provider, not registered globally: Next's request spans stay no-ops,
// so only these LLM spans count against the plan's span allowance.
const provider =
  space && key
    ? new TracerProvider({
        resource: resourceFromAttributes({ "openinference.project.name": arizeProject() }),
        spanProcessors: [
          new SimpleSpanProcessor({
            exporter: new OTLPTraceExporter({
              url: "https://otlp.arize.com/v1/traces",
              headers: { "arize-space-id": space, "arize-api-key": key },
            }),
          }),
        ],
      })
    : null;
const tracer = provider?.getTracer("cozytopia");

/** Spans still open, so a flush after the response can wait for them. */
const open = new Set<Promise<void>>();

/**
 * Starts timing a call. `end` records how it went (once; later calls are
 * ignored). `spanId` names the span (16 hex digits), so a student's 👎 can
 * annotate it later (/api/feedback). A no-op, with no id, when tracing is off.
 */
export function traceCall(call: CallInfo): { end: (result: CallResult) => void; spanId: string | null } {
  if (!tracer) return { end: () => {}, spanId: null };
  const span = tracer.startSpan(`cozytopia.${call.purpose}`);
  let done: () => void = () => {};
  const ended = new Promise<void>((resolve) => (done = resolve));
  open.add(ended);
  let finished = false;
  return {
    spanId: span.spanContext().spanId,
    end(result) {
      if (finished) return;
      finished = true;
      span.setAttributes(spanAttributes(call, result));
      // An aborted call (the visitor left) keeps an unset status.
      if (result.status !== "aborted") span.setStatus({ code: result.status === "ok" ? SpanStatusCode.OK : SpanStatusCode.ERROR });
      span.end();
      open.delete(ended);
      done();
    },
  };
}

/**
 * Sends finished spans. Run after the response: it waits (briefly) for spans
 * whose streams are still winding down, then flushes.
 */
export async function flushTraces(waitMs = 2000): Promise<void> {
  if (!provider) return;
  if (open.size) await Promise.race([Promise.all(open), new Promise((r) => setTimeout(r, waitMs))]);
  await provider.forceFlush();
}
