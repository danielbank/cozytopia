/**
 * A suggestion chip written when the room was made can go stale once the
 * listener changes the Lead by hand: "flute instead of vibes" while the harp
 * plays. Swap chips for the Lead are read against what's playing now.
 */
import type { LeadVoice } from "@cozytopia/music/instruments";

const VOICE_WORDS: Record<string, LeadVoice> = { flute: "flute", vibes: "vibes", vibe: "vibes", vibraphone: "vibes", harp: "harp" };
/** Retired voices, read as the sound that replaced them, and named by it. */
const RETIRED: Record<string, LeadVoice> = { sax: "flute", saxophone: "flute", xylophone: "vibes" };
const voiceOf = (word: string) => VOICE_WORDS[word] ?? RETIRED[word];
const WORD_FOR: Record<LeadVoice, string> = { flute: "flute", vibes: "vibes", harp: "harp" };
const SWAP = /^\s*(\w+) instead of (?:the )?(\w+)\s*$/i;

/**
 * The label to show for a chip while `lead` plays: unchanged unless it swaps
 * one Lead voice for another; then hidden (null) when the voice it offers is
 * already playing, and naming what's playing now otherwise. A retired voice
 * (sax, xylophone) reads as the sound that replaced it, and is named by it.
 */
export function chipLabel(label: string, lead: LeadVoice | null): string | null {
  const m = SWAP.exec(label);
  if (!m || !lead) return label;
  const toWord = m[1]!.toLowerCase();
  const fromWord = m[2]!.toLowerCase();
  const to = voiceOf(toWord);
  const from = voiceOf(fromWord);
  if (!to || !from) return label;
  if (to === lead) return null;
  const offer = RETIRED[toWord] ? WORD_FOR[to] : m[1];
  return from === lead && !RETIRED[toWord] && !RETIRED[fromWord] ? label : `${offer} instead of ${WORD_FOR[lead]}`;
}
