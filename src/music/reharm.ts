/**
 * The band's own reharmonization. Each Song rolls one, then mostly repeats it
 * so the ear can learn it (see `repeatReharm`); a new Song sounds new.
 *
 * - Colour: extend chords (maj7 → maj9 / 6/9, m7 → m9 / m11, 7 → 9 / 13 / 7♭9).
 * - Tritone sub: a resolving dominant moves down a tritone.
 * - ii insertion: a lone resolving dominant gets its related ii in front.
 * - Backdoor: V → I becomes iv7 – ♭VII7 → I.
 *
 * `amount` 0–1 scales how often the structural substitutions fire.
 */

import { isDominant, isMajorTonic, isMinor, mod12, type Bar, type Chord, type Quality } from "./chords";

const pick = <T,>(rng: () => number, xs: readonly T[]): T => xs[Math.floor(rng() * xs.length)]!;

function colour(chord: Chord, next: Chord | undefined, rng: () => number): Chord {
  const q = chord.quality;
  let quality: Quality = q;
  if (q === "maj7") quality = rng() < 0.55 ? "maj9" : rng() < 0.4 ? "69" : "maj7";
  else if (q === "m7") quality = rng() < 0.6 ? "m9" : rng() < 0.3 ? "m11" : "m7";
  else if (q === "7") {
    const toMinor = next && isMinor(next.quality) && mod12(next.degree - chord.degree) === 5;
    quality = toMinor ? "7b9" : rng() < 0.5 ? "9" : rng() < 0.6 ? "13" : "7";
  }
  return { degree: chord.degree, quality };
}

/** Does `chord` resolve down a fifth into `next`? */
const resolves = (chord: Chord, next: Chord | undefined) =>
  !!next && isDominant(chord.quality) && chord.quality !== "7sus" && mod12(next.degree - chord.degree) === 5;

export function reharmonize(bars: readonly Bar[], amount: number, rng: () => number): Bar[] {
  const a = Math.min(1, Math.max(0, amount));
  const flat = (i: number): Chord | undefined => {
    const bar = bars[((i % bars.length) + bars.length) % bars.length];
    return bar?.[0];
  };

  return bars.map((bar, i) => {
    const nextFirst = flat(i + 1);
    const prevBar = bars[(i - 1 + bars.length) % bars.length]!;

    // Structural subs only on one-chord bars, one sub per bar.
    if (bar.length === 1) {
      const chord = bar[0]!;
      if (resolves(chord, nextFirst)) {
        const r = rng();
        const relatedTwo = mod12(chord.degree + 7);
        const prevHasTwo = prevBar.some((c) => c.degree === relatedTwo && isMinor(c.quality));
        if (r < a * 0.2 && isMajorTonic(nextFirst!.quality)) {
          // Backdoor: iv7 – ♭VII7 into the tonic.
          const t = nextFirst!.degree;
          return [{ degree: mod12(t + 5), quality: "m9" }, { degree: mod12(t + 10), quality: "9" }];
        }
        if (r < a * 0.5) {
          return [{ degree: mod12(chord.degree + 6), quality: pick(rng, ["9", "13"] as const) }];
        }
        if (r < a * 0.85 && !prevHasTwo) {
          return [{ degree: relatedTwo, quality: "m9" }, colour(chord, nextFirst, rng)];
        }
      }
    }
    return bar.map((c, j) => colour(c, bar[j + 1] ?? nextFirst, rng));
  });
}

/**
 * A later Chorus of the same Song: the Song's reharm again, with a `fraction`
 * of its bars (chosen at random) taken from a `fresh` roll instead.
 */
export function repeatReharm(base: readonly Bar[], fresh: readonly Bar[], fraction: number, rng: () => number): Bar[] {
  return base.map((bar, i) => (rng() < fraction ? (fresh[i] ?? bar) : bar));
}

/** One way a listener can re-harmonize a bar, by name. */
type SubstitutionKind = "colour" | "tritone" | "backdoor" | "two";

export interface Substitution {
  kind: SubstitutionKind;
  /** Short, plain words for the choice. */
  label: string;
  bar: Bar;
}

const RICH: Partial<Record<Quality, Quality>> = { maj7: "maj9", "6": "69", m7: "m9", m6: "m9", "7": "13", "9": "13" };

/**
 * The Substitutions a listener can pin on bar `i` of a Standard's Changes:
 * the same moves the band makes by itself on each Chorus, but chosen, so
 * they're deterministic. At most three, the richer colour first.
 */
export function substitutionsFor(bars: readonly Bar[], i: number): Substitution[] {
  const n = bars.length;
  const bar = bars[i];
  if (!bar) return [];
  const next = bars[(i + 1) % n]?.[0];
  const prev = bars[(i - 1 + n) % n]!;
  const out: Substitution[] = [];

  const richer = bar.map((c, j) => {
    const after = bar[j + 1] ?? next;
    const toMinor = after && isMinor(after.quality) && mod12(after.degree - c.degree) === 5;
    const q = isDominant(c.quality) && toMinor ? "7b9" : (RICH[c.quality] ?? c.quality);
    return { degree: c.degree, quality: q };
  });
  if (richer.some((c, j) => c.quality !== bar[j]!.quality)) out.push({ kind: "colour", label: "richer colour", bar: richer });

  if (bar.length === 1 && resolves(bar[0]!, next)) {
    const chord = bar[0]!;
    out.push({ kind: "tritone", label: "tritone sub", bar: [{ degree: mod12(chord.degree + 6), quality: "9" }] });
    if (isMajorTonic(next!.quality)) {
      const t = next!.degree;
      out.push({ kind: "backdoor", label: "backdoor", bar: [{ degree: mod12(t + 5), quality: "m9" }, { degree: mod12(t + 10), quality: "9" }] });
    }
    const two = mod12(chord.degree + 7);
    if (!prev.some((c) => c.degree === two && isMinor(c.quality))) {
      out.push({ kind: "two", label: "a ii in front", bar: [{ degree: two, quality: "m9" }, { degree: chord.degree, quality: chord.quality }] });
    }
  }
  return out.slice(0, 3);
}

/** A pin's key: the Standard and the bar (0-based), so it comes back when the radio does. */
export const pinKey = (standard: string, bar: number) => `${standard}#${bar}`;

/** This Chorus's bars with the listener's pins laid over the band's own reharmonizing. */
export function applyPins(played: readonly Bar[], standard: string, pins: Readonly<Record<string, Bar>>): Bar[] {
  return played.map((bar, i) => pins[pinKey(standard, i)] ?? bar);
}
