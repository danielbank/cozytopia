/**
 * Chord vocabulary for the Track: qualities, their intervals, names, and a
 * parser for chart-style chord symbols ("Cm7", "B♭maj7", "Am7b5", "G7alt").
 *
 * A `Chord` is stored relative to a tonic (`degree` = semitones above it), so
 * a Standard's Changes can be played in any key.
 */

export type Quality =
  | "maj7"
  | "maj9"
  | "maj7#11"
  | "6"
  | "69"
  | "m7"
  | "m9"
  | "m11"
  | "m6"
  | "mmaj7"
  | "7"
  | "9"
  | "13"
  | "7b9"
  | "7alt"
  | "7sus"
  | "m7b5"
  | "dim7";

/** Intervals in semitones above the root. */
export const INTERVALS: Record<Quality, readonly number[]> = {
  maj7: [0, 4, 7, 11],
  maj9: [0, 4, 7, 11, 14],
  "maj7#11": [0, 4, 7, 11, 14, 18],
  "6": [0, 4, 7, 9],
  "69": [0, 4, 7, 9, 14],
  m7: [0, 3, 7, 10],
  m9: [0, 3, 7, 10, 14],
  m11: [0, 3, 7, 10, 14, 17],
  m6: [0, 3, 7, 9, 14],
  mmaj7: [0, 3, 7, 11, 14],
  "7": [0, 4, 7, 10],
  "9": [0, 4, 7, 10, 14],
  "13": [0, 4, 10, 14, 21],
  "7b9": [0, 4, 7, 10, 13],
  "7alt": [0, 4, 10, 13, 15],
  "7sus": [0, 5, 7, 10, 14],
  m7b5: [0, 3, 6, 10],
  dim7: [0, 3, 6, 9],
};

const LABEL: Record<Quality, string> = {
  maj7: "maj7",
  maj9: "maj9",
  "maj7#11": "maj7♯11",
  "6": "6",
  "69": "6/9",
  m7: "m7",
  m9: "m9",
  m11: "m11",
  m6: "m6",
  mmaj7: "m(maj7)",
  "7": "7",
  "9": "9",
  "13": "13",
  "7b9": "7♭9",
  "7alt": "7alt",
  "7sus": "7sus",
  m7b5: "m7♭5",
  dim7: "°7",
};

export interface Chord {
  degree: number;
  quality: Quality;
}

/** One bar holds one chord (4 beats) or two (2 beats each). */
export type Bar = readonly Chord[];

const DOMINANTS: ReadonlySet<Quality> = new Set(["7", "9", "13", "7b9", "7alt", "7sus"]);
const MINORS: ReadonlySet<Quality> = new Set(["m7", "m9", "m11", "m6", "mmaj7", "m7b5"]);

export const isDominant = (q: Quality) => DOMINANTS.has(q);
export const isMinor = (q: Quality) => MINORS.has(q);
export const isMajorTonic = (q: Quality) => q === "maj7" || q === "maj9" || q === "6" || q === "69" || q === "maj7#11";

const NOTE_NAMES = ["C", "D♭", "D", "E♭", "E", "F", "G♭", "G", "A♭", "A", "B♭", "B"];
export const KEY_NAMES = NOTE_NAMES;

export const mod12 = (n: number) => ((n % 12) + 12) % 12;

function pitchClassName(pc: number): string {
  return NOTE_NAMES[mod12(pc)]!;
}

export function chordRootPc(chord: Chord, key: number): number {
  return mod12(key + chord.degree);
}

export function chordName(chord: Chord, key: number): string {
  return `${pitchClassName(key + chord.degree)}${LABEL[chord.quality]}`;
}

/** One bar of a Vamp as the band plays it this Song, for the Radio's chord strip. */
export interface ChartBar {
  /** Chord names, one per chord in the bar. */
  chords: string[];
  /** The band reharmonized this bar's roots this Song (not just added colour). */
  reharmonized: boolean;
  /** The Hook plays over this bar in the Section showing. */
  hook: boolean;
}

/**
 * Bars as the band plays them, for showing: each bar's chord names, and
 * whether the reharmonizer moved its roots (a tritone sub, a backdoor, an
 * inserted ii) rather than only extending the chords. `hook` marks the bars
 * the Hook plays over.
 */
export function playedChart(
  played: readonly Bar[],
  original: readonly Bar[],
  key: number,
  hook: (i: number) => boolean = () => false,
): ChartBar[] {
  return played.map((bar, i) => ({
    chords: bar.map((c) => chordName(c, key)),
    reharmonized: substituted(bar, original[i]),
    hook: hook(i),
  }));
}

/** Whether `played` moved any root of `original` (a Substitution), rather than only colouring its chords. */
export function substituted(played: Bar, original: Bar | undefined): boolean {
  const roots = (b: readonly Chord[] | undefined) => (b ?? []).map((c) => c.degree).join(",");
  return roots(played) !== roots(original);
}

export function chordTones(chord: Chord, key: number): number[] {
  const root = chordRootPc(chord, key);
  return INTERVALS[chord.quality].map((i) => mod12(root + i));
}

/**
 * A chord's guide tones as pitch classes: its 3rd (the 4th of a sus chord)
 * and its 7th (the 6th of a 6 chord or a diminished 7th). `withRoot` adds the
 * root, for a Substitution whose root is the new sound (a tritone sub).
 */
export function guideTones(chord: Chord, key: number, withRoot = false): number[] {
  const iv = INTERVALS[chord.quality];
  const third = iv.find((i) => i === 3 || i === 4) ?? (iv.includes(5) ? 5 : undefined);
  const seventh = iv.find((i) => i === 10 || i === 11) ?? (iv.includes(9) ? 9 : undefined);
  const root = chordRootPc(chord, key);
  const out = [third, seventh].filter((i): i is number => i !== undefined).map((i) => mod12(root + i));
  if (withRoot || out.length === 0) out.push(root);
  return out;
}

const LETTER: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** Chart spellings → Quality. Bare triads get lo-fi colour (C → 6/9, Cm → m9). */
const QUALITY_ALIASES: Record<string, Quality> = {
  "": "69",
  maj: "69",
  maj7: "maj7",
  "∆": "maj7",
  "∆7": "maj7",
  maj9: "maj9",
  "maj7#11": "maj7#11",
  "6": "6",
  "69": "69",
  "6/9": "69",
  m: "m9",
  "-": "m9",
  m7: "m7",
  "-7": "m7",
  m9: "m9",
  m11: "m11",
  m6: "m6",
  "-6": "m6",
  mmaj7: "mmaj7",
  "m(maj7)": "mmaj7",
  "-∆": "mmaj7",
  "7": "7",
  "9": "9",
  "13": "13",
  "7b9": "7b9",
  "7#9": "7alt",
  "7alt": "7alt",
  "7#11": "9",
  "7sus": "7sus",
  "7sus4": "7sus",
  "9sus": "7sus",
  m7b5: "m7b5",
  ø: "m7b5",
  ø7: "m7b5",
  dim7: "dim7",
  o7: "dim7",
  "°7": "dim7",
};

export function parsePitchClass(name: string): number {
  const m = /^([A-G])([b#♭♯]?)$/.exec(name);
  if (!m) throw new Error(`Bad note name: ${name}`);
  const acc = m[2] === "b" || m[2] === "♭" ? -1 : m[2] === "#" || m[2] === "♯" ? 1 : 0;
  return mod12(LETTER[m[1]!]! + acc);
}

/** Parse one chord symbol relative to `tonic`. Throws on anything unknown. */
export function parseChord(symbol: string, tonic: number): Chord {
  const m = /^([A-G][b#♭♯]?)(.*)$/.exec(symbol.trim());
  if (!m) throw new Error(`Bad chord symbol: ${symbol}`);
  const quality = QUALITY_ALIASES[m[2]!];
  if (!quality) throw new Error(`Unknown chord quality in: ${symbol}`);
  return { degree: mod12(parsePitchClass(m[1]!) - tonic), quality };
}

/**
 * Parse a chart: bars separated by `|`, one or two chords per bar.
 * `"Cm7 F7 | B♭maj7 |"` → two bars.
 */
export function parseChart(chart: string, tonic: number): Bar[] {
  return chart
    .split("|")
    .map((b) => b.trim())
    .filter(Boolean)
    .map((b) => {
      const chords = b.split(/\s+/).map((s) => parseChord(s, tonic));
      if (chords.length > 2) throw new Error(`Max two chords per bar: "${b}"`);
      return chords;
    });
}
