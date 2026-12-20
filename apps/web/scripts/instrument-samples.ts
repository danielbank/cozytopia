/**
 * Builds the sampled Instruments' note files in `public/instruments/<name>/`.
 *
 * Downloads each original recording (CC0: VSCO-2-CE by Versilian Studios
 * and Ivy Audio, Karoryfer Samples, and Osiris Piano by both; CC BY 4.0:
 * jRhodes3d by Jeff Learman, credited in the README), folds it to mono, trims the lead-in
 * silence and the tail, levels every note to the same loudness (the source
 * recordings vary by up to 20 dB note to note) and encodes Opus (`.webm`) plus an AAC (`.m4a`) fallback,
 * like the Beds. It also writes `packages/music/src/sampleMaps.ts`, which maps each
 * Instrument's real pitches to its files.
 *
 *   node scripts/instrument-samples.ts            # all Instruments
 *   node scripts/instrument-samples.ts osiris harp   # just these
 *
 * Several source sets name their notes an octave off; `shift` corrects that,
 * so every key in the maps is the pitch you actually hear.
 */

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const VSCO = "https://raw.githubusercontent.com/sgossner/VSCO-2-CE/master/";
const KARORYFER = "https://raw.githubusercontent.com/sfzinstruments/";
const OSIRIS = "https://raw.githubusercontent.com/sfzinstruments/Osiris_Piano/main/";
const JRHODES = "https://raw.githubusercontent.com/sfzinstruments/jlearman.jRhodes3d/master/";

interface Source {
  /** Real pitch (as heard) → source file URL. */
  notes: Record<string, string>;
  /** Seconds kept after the attack; the last `fade` of them fade out. */
  keep: number;
  fade: number;
  /** Each note's mean level after gain, dB (about the tonejs set's, which the levels were tuned by ear against). */
  level?: number;
  /** Retune the whole set by this many cents (measured offsets from A440). */
  cents?: number;
}

const NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const noteName = (midi: number) => `${NAMES[midi % 12]}${Math.floor(midi / 12) - 1}`;
const FLAT: Record<string, string> = { "C#": "db", "D#": "eb", "F#": "gb", "G#": "ab", "A#": "bb" };
/** Karoryfer's file spelling (lower case, flats) of a MIDI note `shift` octaves from the real one. */
const karoryfer = (midi: number, shift: number) => {
  const n = midi + 12 * shift;
  const pc = NAMES[n % 12]!;
  return `${FLAT[pc] ?? pc.toLowerCase()}${Math.floor(n / 12) - 1}`;
};
const range = (from: number, to: number, step: number) => {
  const out: number[] = [];
  for (let m = from; m <= to; m += step) out.push(m);
  return out;
};
const map = (midis: number[], url: (m: number) => string) => Object.fromEntries(midis.map((m) => [noteName(m), url(m)]));

const SOURCES: Record<string, Source> = {
  // VSCO Upright Piano: file index n is MIDI 21 + 2n (MappingChart.txt); mf layer.
  piano: {
    notes: map(range(41, 89, 4), (m) => `${VSCO}Keys/Upright%20Piano/Player_dyn2_rr1_${String((m - 21) / 2).padStart(3, "0")}.wav`),
    keep: 4,
    fade: 1.2,
  },
  // Sneakybass pizzicato: names are an octave high. Its E1 is ~60 cents flat and its
  // G3 is mostly body thump, so the set runs G1–E3 (the bass's roots sit at A1–G#2).
  sneakybass: {
    notes: map(range(31, 52, 3), (m) => `${KARORYFER}karoryfer.sneakybass/main/Samples/pluck/sneakybass_${karoryfer(m, 1)}_pluck_rr1.wav`),
    keep: 2.4,
    fade: 0.6,
  },
  // Pastabass `fetuccine` (flatwound, fingered, neck pickup): names are an octave high.
  electric: {
    notes: map(range(28, 55, 3), (m) => `${KARORYFER}karoryfer.pastabass/master/samples/fetuccine/${karoryfer(m, 1)}_vl3_rr1.wav`),
    keep: 2.6,
    fade: 0.8,
  },
  // VSCO harp, mf, true pitch.
  harp: {
    notes: map([59, 62, 65, 69, 72, 76, 79, 83, 86, 89], (m) => `${VSCO}Strings/Harp/KSHarp_${noteName(m)}_mf.wav`),
    keep: 3.5,
    fade: 1,
    cents: 10,
  },
  // Osiris Piano, una corda, mic A, the soft layer: names are an octave low.
  osiris: {
    notes: map([48, 52, 57, 60, 64, 69, 72, 76, 81, 84], (m) => `${OSIRIS}UC/A/Piano_UC_MicA_${noteName(m - 12)}_vl1.flac`),
    keep: 4,
    fade: 1.2,
  },
  // jRhodes3d (CC BY 4.0), mono, velocity layer 2 (layers 1 and 3 stop above B4): true pitch, MIDI number in the name.
  jrhodes: {
    notes: map(
      [40, 45, 50, 55, 59, 62, 65, 71, 76, 81],
      (m) => `${JRHODES}jRhodes3d-mono/A_${String(m).padStart(3, "0")}__${noteName(m)}_2.flac`,
    ),
    keep: 4,
    fade: 1.2,
  },
};

const CACHE = join(tmpdir(), "cozytopia-instrument-samples");
const OUT = join(import.meta.dirname, "..", "public", "instruments");
const MAPS = join(import.meta.dirname, "..", "..", "..", "packages", "music", "src", "sampleMaps.ts");

async function download(url: string): Promise<string> {
  const file = join(CACHE, encodeURIComponent(url));
  if (existsSync(file)) return file;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  return file;
}

const ff = (args: string[]) => execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], { encoding: "utf8" });

/** Mean and peak level of the trimmed mono note, dB (volumedetect reports on stderr). */
function levels(wav: string, src: Source): { mean: number; peak: number } {
  const { stderr } = spawnSync("ffmpeg", ["-hide_banner", "-i", wav, "-af", `${chain(src, 0)},volumedetect`, "-f", "null", "-"], {
    encoding: "utf8",
  });
  const mean = /mean_volume: (-?[\d.]+) dB/.exec(stderr)?.[1];
  const peak = /max_volume: (-?[\d.]+) dB/.exec(stderr)?.[1];
  if (mean === undefined || peak === undefined) throw new Error(`no levels for ${wav}`);
  return { mean: Number(mean), peak: Number(peak) };
}

/** Never push a note's peak past this, even if it lands a little under the level. */
const PEAK_CEILING = -1;

/** Mono, lead-in silence removed, kept length with a fade, then gain. */
function chain(src: Source, gainDb: number): string {
  const rate = 48000 * 2 ** ((src.cents ?? 0) / 1200);
  return [
    "aformat=channel_layouts=mono",
    "aresample=48000",
    `asetrate=${rate.toFixed(2)}`,
    "aresample=48000",
    "silenceremove=start_periods=1:start_threshold=-50dB",
    `atrim=0:${src.keep}`,
    `afade=t=out:st=${src.keep - src.fade}:d=${src.fade}`,
    `volume=${gainDb.toFixed(2)}dB`,
  ].join(",");
}

async function build(name: string, src: Source) {
  mkdirSync(join(OUT, name), { recursive: true });
  const files = Object.fromEntries(await Promise.all(Object.entries(src.notes).map(async ([n, url]) => [n, await download(url)] as const)));
  const gains: string[] = [];
  for (const [note, wav] of Object.entries(files)) {
    const { mean, peak } = levels(wav, src);
    const gain = Math.min((src.level ?? -20) - mean, PEAK_CEILING - peak);
    gains.push(`${note} ${gain >= 0 ? "+" : ""}${gain.toFixed(1)}`);
    const base = join(OUT, name, note.replace("#", "s"));
    const af = chain(src, gain);
    ff(["-i", wav, "-af", af, "-ar", "48000", "-c:a", "libopus", "-b:a", "64k", `${base}.webm`]);
    ff(["-i", wav, "-af", af, "-ar", "44100", "-c:a", "aac", "-b:a", "96k", `${base}.m4a`]);
  }
  console.log(`${name}: ${gains.join(", ")} dB`);
}

mkdirSync(CACHE, { recursive: true });
const only = process.argv.slice(2);
for (const [name, src] of Object.entries(SOURCES)) {
  if (only.length && !only.includes(name)) continue;
  await build(name, src);
}

const maps = Object.fromEntries(Object.entries(SOURCES).map(([name, src]) => [name, Object.keys(src.notes)]));
const existing = existsSync(MAPS) ? readFileSync(MAPS, "utf8") : "";
const body = `/** Generated by scripts/instrument-samples.ts: each sampled Instrument's notes (real pitch), as files in public/instruments/<name>/. */
export const SAMPLE_NOTES = {
${Object.entries(maps)
  .map(([k, v]) => `  ${k}: ${JSON.stringify(v)},`)
  .join("\n")}
} as const;
`;
if (body !== existing) writeFileSync(MAPS, body);
