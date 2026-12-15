/**
 * A suggestion chip written when the room was made can go stale once the
 * listener changes the Lead by hand: "flute instead of vibes" while the harp
 * plays. Swap chips for the Lead are read against what's playing now.
 */
import type { LeadVoice } from "@/music/instruments";

const VOICE_WORDS: Record<string, LeadVoice> = { flute: "flute", vibes: "vibes", vibe: "vibes", vibraphone: "vibes", harp: "harp" };
const WORD_FOR: Record<LeadVoice, string> = { flute: "flute", vibes: "vibes", harp: "harp" };
const SWAP = /^\s*(\w+) instead of (?:the )?(\w+)\s*$/i;

/**
 * The label to show for a chip while `lead` plays: unchanged unless it swaps
 * one Lead voice for another; then hidden (null) when the voice it offers is
 * already playing, and naming what's playing now otherwise.
 */
export function chipLabel(label: string, lead: LeadVoice | null): string | null {
  const m = SWAP.exec(label);
  if (!m || !lead) return label;
  const to = VOICE_WORDS[m[1]!.toLowerCase()];
  const from = VOICE_WORDS[m[2]!.toLowerCase()];
  if (!to || !from) return label;
  if (to === lead) return null;
  return from === lead ? label : `${m[1]} instead of ${WORD_FOR[lead]}`;
}
