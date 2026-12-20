/**
 * The band's own reharmonization. Each Song rolls its Substitutions once per
 * Vamp and repeats them on every pass, so the ear learns them; a new Song
 * sounds new. Bars under the Hook only ever get colour, never a Substitution.
 *
 * - Colour: extend chords (maj7 → maj9 / 6/9, m7 → m9 / m11, 7 → 9 / 13 / 7♭9).
 * - Tritone sub: a resolving dominant moves down a tritone.
 * - ii insertion: a lone resolving dominant gets its related ii in front.
 * - Backdoor: V → I becomes iv7 – ♭VII7 → I.
 *
 * `amount` 0–1 scales how often the structural substitutions fire, and
 * `extend` 0–1 how often a chord gets its colour (both come from **Colour**).
 */

import { isDominant, isMajorTonic, isMinor, mod12, type Bar, type Chord, type Quality } from "./chords";

const pick = <T>(rng: () => number, xs: readonly T[]): T => xs[Math.floor(rng() * xs.length)]!;

function colour(chord: Chord, next: Chord | undefined, rng: () => number, extend: number): Chord {
  // Below full colour some chords stay as written (the extra roll only then, so full colour plays as it always has).
  if (extend < 1 && rng() >= extend) return chord;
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

/**
 * `bars` loop (a Vamp): the last bar resolves into the first. Bars for which
 * `keep(i)` is true get colour only, never a Substitution.
 */
/** The structural Substitutions, by kind. */
export type SwapKind = "tritone" | "two" | "backdoor" | "leadin";

/** The related ii of a dominant (a fifth above its root). */
const relatedTwo = (chord: Chord) => mod12(chord.degree + 7);
/** A dominant moved down a tritone. */
const tritoneOf = (chord: Chord, quality: Quality = "9"): Bar => [{ degree: mod12(chord.degree + 6), quality }];
/** The ii in front of the dominant. */
const twoFiveOf = (chord: Chord, dominant: Chord = chord): Bar => [{ degree: relatedTwo(chord), quality: "m9" }, dominant];
/** iv7 – ♭VII7 into the tonic `tonic`. */
const backdoorOf = (tonic: Chord): Bar => [
  { degree: mod12(tonic.degree + 5), quality: "m9" },
  { degree: mod12(tonic.degree + 10), quality: "9" },
];

/** The bar's chord, then the dominant of the next bar's root on beat 3. */
const leadInOf = (chord: Chord, next: Chord): Bar => [
  chord,
  { degree: mod12(next.degree + 7), quality: isMinor(next.quality) ? "7b9" : "9" },
];

/**
 * The Substitutions a listener can pin on bar `i` of a looping Vamp (one-chord
 * bars only). Wider than the band's own rolls, so most bars offer something:
 * - any dominant: its tritone sub, and its ii in front (unless the bar before
 *   already has it); the backdoor when it resolves into a major tonic;
 * - any other chord: a lead-in, its second half becoming the dominant of the
 *   next bar's chord (when the next bar moves somewhere new).
 * The chords are the plain version of each.
 */
export function swapsFor(bars: readonly Bar[], i: number): { kind: SwapKind; bar: Bar }[] {
  const n = bars.length;
  const bar = bars[i];
  if (!bar || bar.length !== 1) return [];
  const chord = bar[0]!;
  const next = bars[(i + 1) % n]?.[0];
  const prevBar = bars[(i - 1 + n) % n]!;
  const out: { kind: SwapKind; bar: Bar }[] = [];
  if (isDominant(chord.quality) && chord.quality !== "7sus") {
    out.push({ kind: "tritone", bar: tritoneOf(chord) });
    if (!prevBar.some((c) => c.degree === relatedTwo(chord) && isMinor(c.quality))) out.push({ kind: "two", bar: twoFiveOf(chord) });
    if (resolves(chord, next) && isMajorTonic(next!.quality)) out.push({ kind: "backdoor", bar: backdoorOf(next!) });
  } else if (next && next.degree !== chord.degree && mod12(next.degree + 7) !== chord.degree) {
    out.push({ kind: "leadin", bar: leadInOf(chord, next) });
  }
  return out;
}

export function reharmonize(
  bars: readonly Bar[],
  amount: number,
  rng: () => number,
  extend = 1,
  keep: (i: number) => boolean = () => false,
): Bar[] {
  const a = Math.min(1, Math.max(0, amount));
  const flat = (i: number): Chord | undefined => {
    const bar = bars[((i % bars.length) + bars.length) % bars.length];
    return bar?.[0];
  };

  return bars.map((bar, i) => {
    const nextFirst = flat(i + 1);
    const prevBar = bars[(i - 1 + bars.length) % bars.length]!;

    // Structural subs only on one-chord bars, one sub per bar.
    if (bar.length === 1 && !keep(i)) {
      const chord = bar[0]!;
      if (resolves(chord, nextFirst)) {
        const r = rng();
        const prevHasTwo = prevBar.some((c) => c.degree === relatedTwo(chord) && isMinor(c.quality));
        if (r < a * 0.2 && isMajorTonic(nextFirst!.quality)) return backdoorOf(nextFirst!);
        if (r < a * 0.5) return tritoneOf(chord, pick(rng, ["9", "13"] as const));
        if (r < a * 0.85 && !prevHasTwo) return twoFiveOf(chord, colour(chord, nextFirst, rng, extend));
      }
    }
    return bar.map((c, j) => colour(c, bar[j + 1] ?? nextFirst, rng, extend));
  });
}

/**
 * How far the band reharmonizes for a **Colour** (0 plain … 1 jazzy): `amount`
 * for its Substitutions and `extend`, how often a chord gets its colour
 * (always from the default 0.4 up; the plain end leaves more chords as written).
 */
export function colourReharm(colour: number): { amount: number; extend: number } {
  const c = Math.min(1, Math.max(0, colour));
  return { amount: Math.min(1, c * 1.1), extend: Math.min(1, c * 2.5) };
}

/** A Song's own take on a Vamp at a Colour: its Substitutions, picked once, with the bars `keep` says (the Hook's) left unsubstituted. */
export function reharmVamp(bars: readonly Bar[], colour: number, rng: () => number, keep?: (i: number) => boolean): Bar[] {
  const { amount, extend } = colourReharm(colour);
  return reharmonize(bars, amount, rng, extend, keep);
}

/**
 * The Colour moved mid-Section: bars before `from` keep what the band planned
 * (they're already playing or scheduled), the rest take a `fresh` roll.
 */
export function recolourFrom(played: readonly Bar[], fresh: readonly Bar[], from: number): Bar[] {
  return played.map((bar, i) => (i < from ? bar : (fresh[i] ?? bar)));
}
