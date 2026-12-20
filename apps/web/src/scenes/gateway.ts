/**
 * Calls to the AI Gateway for scenes: a JSON-answering chat (optionally with
 * an image) and a FLUX plate. Takes the key and base URL from the caller so
 * the eval suite and the server share it.
 */

export interface Gateway {
  apiKey: string;
  baseURL: string;
}

export const PLATE_MODEL = "bfl/flux-3.1-image";
/** The gateway's price for one 2560×1440 fast plate; image calls report no usage. */
const PLATE_COST = 0.02;

/** A gateway call that failed with an HTTP status (402 or 429: the key's budget or rate limit is spent). */
class GatewayError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "GatewayError";
  }
}

export interface Answer<T> {
  json: T;
  ms: number;
  cost: number;
}

/** One chat turn whose answer is a JSON object; the first `{…}` in the reply is parsed. A reply that doesn't parse is asked again, once. */
export async function askJson<T>(gw: Gateway, model: string, text: string, image?: { mime: string; data: Buffer }): Promise<Answer<T>> {
  try {
    return await askOnce<T>(gw, model, text, image);
  } catch (e) {
    if (!(e instanceof SyntaxError) && !/gave no JSON \(200\)/.test((e as Error).message)) throw e;
    return await askOnce<T>(gw, model, text, image);
  }
}

async function askOnce<T>(gw: Gateway, model: string, text: string, image?: { mime: string; data: Buffer }): Promise<Answer<T>> {
  const t0 = Date.now();
  const content = image
    ? [
        { type: "image_url", image_url: { url: `data:${image.mime};base64,${image.data.toString("base64")}` } },
        { type: "text", text },
      ]
    : text;
  const r = await fetch(`${gw.baseURL}/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${gw.apiKey}` },
    body: JSON.stringify({
      model,
      max_tokens: 8000,
      messages: [{ role: "user", content }],
      ...(model.startsWith("anthropic/") ? { reasoning_effort: "low" } : {}),
    }),
  });
  if (!r.ok) {
    const e = (await r.json().catch(() => ({}))) as { error?: unknown };
    throw new GatewayError(`${model} ${r.status}: ${JSON.stringify(e.error ?? "").slice(0, 200)}`, r.status);
  }
  const j = (await r.json().catch(() => ({}))) as {
    choices?: { message?: { content?: string } }[];
    usage?: { cost?: number };
    error?: unknown;
  };
  const reply = j.choices?.[0]?.message?.content ?? "";
  const m = /\{[\s\S]*\}/.exec(reply);
  if (!m) throw new Error(`${model} gave no JSON (${r.status}): ${JSON.stringify(j.error ?? reply).slice(0, 200)}`);
  return { json: JSON.parse(m[0]) as T, ms: Date.now() - t0, cost: j.usage?.cost ?? 0 };
}

/**
 * Paint one 2560×1440 JPEG plate, at FLUX's strictest safety setting (0; the
 * gateway rejects values outside 0–6, so it does reach FLUX).
 */
export async function paintPlate(gw: Gateway, prompt: string): Promise<{ buf: Buffer; ms: number; cost: number }> {
  try {
    return await paintOnce(gw, prompt);
  } catch (e) {
    // A passing 5xx (FLUX "temporarily unavailable"): once more. A spent budget (402/429) or a refusal isn't retried.
    if (!(e instanceof GatewayError) || e.status < 500) throw e;
    return await paintOnce(gw, prompt);
  }
}

async function paintOnce(gw: Gateway, prompt: string): Promise<{ buf: Buffer; ms: number; cost: number }> {
  const t0 = Date.now();
  const r = await fetch(`${gw.baseURL}/images/generations`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${gw.apiKey}` },
    body: JSON.stringify({
      model: PLATE_MODEL,
      prompt,
      n: 1,
      providerOptions: { blackForestLabs: { width: 2560, height: 1440, mode: "fast", outputFormat: "jpeg", safetyTolerance: 0 } },
    }),
  });
  if (!r.ok) {
    const e = await r.json().catch(() => ({}));
    throw new GatewayError(`paint ${r.status}: ${JSON.stringify(e).slice(0, 300)}`, r.status);
  }
  const j = (await r.json().catch(() => ({}))) as { data?: { b64_json?: string }[] };
  const b = j.data?.[0]?.b64_json;
  if (!b) throw new GatewayError(`paint ${r.status}: ${JSON.stringify(j).slice(0, 300)}`, r.status);
  return { buf: Buffer.from(b, "base64"), ms: Date.now() - t0, cost: PLATE_COST };
}
