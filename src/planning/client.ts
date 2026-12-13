/**
 * One model turn of the Planning session, streamed from the stateless route:
 * the whole conversation goes up each time, the turn's text comes back.
 */

import { planningPrompt } from "./prompt";
import type { Message } from "./session";
import { failureMessage } from "@/room/resting";

let prompt: string | null = null;
const systemPrompt = () => (prompt ??= planningPrompt());

export async function streamTurn(messages: Message[], signal: AbortSignal, onText: (text: string) => void): Promise<string> {
  const res = await fetch("/api/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ systemPrompt: systemPrompt(), messages, purpose: "planning" }),
    signal,
  });
  if (!res.ok || !res.body) {
    throw new Error(failureMessage(res.status, await res.text().catch(() => "")));
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let acc = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    acc += dec.decode(value, { stream: true });
    onText(acc);
  }
  return acc;
}
