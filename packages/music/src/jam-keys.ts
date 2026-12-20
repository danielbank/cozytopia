/**
 * The Jam's keys, the same wherever it's played: the computer keys that play
 * which notes, where each key is drawn, and how each lights.
 *
 * Imports nothing, so the Station player can bundle it and the web Room can
 * import it as is. The Station's hooks get the layout and the lights from the
 * player, over its socket.
 */

/** [key, semitones above the tonic]. */
type JamWhiteKey = readonly [key: string, semis: number];
/** [key, semitones above the tonic, index of the white key to its left]. */
type JamBlackKey = readonly [key: string, semis: number, left: number];

export interface JamLayout {
  /** The white keys, low to high. */
  white: readonly JamWhiteKey[];
  /** The black keys, low to high, each between `white[left]` and the next. */
  black: readonly JamBlackKey[];
  /** A key typed with Shift → the key it is unshifted, where lowercasing doesn't say. */
  shifted: Readonly<Record<string, string>>;
}

/**
 * As on a piano: white keys on the home row, black keys on the row above.
 * `a` is the Song's tonic, and `q`, the note under it, is white (B under C),
 * so the black keys read two, then three.
 */
export const JAM_LAYOUT: JamLayout = {
  white: [
    ["q", -1],
    ["a", 0],
    ["s", 2],
    ["d", 4],
    ["f", 5],
    ["g", 7],
    ["h", 9],
    ["j", 11],
    ["k", 12],
    ["l", 14],
    [";", 16],
    ["'", 17],
  ],
  black: [
    ["w", 1, 1],
    ["e", 3, 2],
    ["t", 6, 4],
    ["y", 8, 5],
    ["u", 10, 6],
    ["o", 13, 8],
    ["p", 15, 9],
  ],
  shifted: { ":": ";", '"': "'" },
};

/** The piano's ends, as MIDI notes. A Jam never plays outside them. */
export const JAM_MIDI_LOW = 24;
export const JAM_MIDI_HIGH = 108;

const SEMIS = new Map<string, number>([...JAM_LAYOUT.white, ...JAM_LAYOUT.black].map(([key, semis]) => [key, semis]));

/** The key unshifted: `A` → `a`, `:` → `;`. */
const unshift = (key: string) => JAM_LAYOUT.shifted[key] ?? key.toLowerCase();

/** A note key's semitones above the tonic, Shift or not. Undefined: not a note key. */
export function jamSemis(key: string): number | undefined {
  return SEMIS.get(unshift(key));
}

const mod12 = (n: number) => ((n % 12) + 12) % 12;

/**
 * The MIDI note a key plays: `a` is the tonic (`keyPc`, 0 = C) at or below
 * middle C, moved by `octave`, and an octave up with Shift (`shift`, or a key
 * typed shifted). Past the piano's ends, the same note an octave in. Null: not
 * a note key.
 */
export function keyToMidi(key: string, shift: boolean, keyPc: number, octave: number): number | null {
  const semis = jamSemis(key);
  if (semis === undefined) return null;
  const up = shift || unshift(key) !== key;
  let midi = 60 - mod12(12 - keyPc) + semis + 12 * octave + (up ? 12 : 0);
  while (midi > JAM_MIDI_HIGH) midi -= 12;
  while (midi < JAM_MIDI_LOW) midi += 12;
  return midi;
}

/** How a key lights: a tone of the chord sounding now, the pentatonic, or outside it. */
export type JamLight = "chord" | "scale" | "out";

const PENTATONIC = { major: [0, 2, 4, 7, 9], minor: [0, 3, 5, 7, 10] };

/**
 * How each of the twelve notes lights, counted in semitones above the tonic:
 * a key `semis` above it lights as `lights[mod 12 of semis]`. `chordTones` are
 * pitch classes (0 = C), as the engine's state gives them.
 */
export function jamLights(keyPc: number, minor: boolean, chordTones: readonly number[]): JamLight[] {
  const scale = minor ? PENTATONIC.minor : PENTATONIC.major;
  return Array.from({ length: 12 }, (_, semis) =>
    chordTones.includes(mod12(keyPc + semis)) ? "chord" : scale.includes(semis) ? "scale" : "out",
  );
}
