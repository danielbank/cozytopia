/**
 * The beat: a drum grid like a step sequencer's, voices × 16 steps a bar ×
 * 1, 2 or 4 bars. The program writes it (`Beat` and its `Hit` rows), or the
 * band falls back to a built-in grid for the song's feel.
 *
 * Playing it, the band builds up (the first two voices from the top, then one
 * more every four bars), fills the last bar of each phrase, and thins out
 * before a song ends. Pure and seeded: the engine asks for each bar's hits.
 */

/** The kit's voices. On brushes, the snare is a brush slap and the hats are brush strokes. */
export type BeatVoice = "kick" | "snare" | "rim" | "hat" | "openhat" | "ride";
export const BEAT_VOICES: readonly BeatVoice[] = ["kick", "snare", "rim", "hat", "openhat", "ride"];

const STEPS_PER_BAR = 16;
export const BEAT_BARS = [1, 2, 4] as const;
const MAX_BEAT_ROWS = 8;

interface BeatRow {
  voice: BeatVoice;
  /** Steps that hit, 0 … bars × 16 − 1. */
  steps: number[];
  /** Ghost notes: the same voice, barely touched. */
  ghosts: number[];
}

export interface BeatGrid {
  bars: (typeof BEAT_BARS)[number];
  /** In the order they join as the beat builds up. */
  rows: BeatRow[];
}

export interface BeatHit {
  /** Step within the bar, 0–15. */
  step: number;
  voice: BeatVoice;
  velocity: number;
}

/** The bar a row joins at, counting from the song's first bar. */
const entryBar = (row: number) => (row < 2 ? 0 : 4 * (row - 1));

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

/** Hits by voice: an accent on the downbeat, a little life in every other. */
function hitVelocity(voice: BeatVoice, step: number, rng: () => number): number {
  const base = voice === "kick" ? (step === 0 ? 0.95 : 0.82) : voice === "snare" || voice === "rim" ? 0.85 : step % 4 === 0 ? 0.62 : step % 2 === 0 ? 0.5 : 0.4;
  return base + (rng() - 0.5) * 0.08;
}

/** The end of a phrase's last bar, rewritten: a few ways to lead into the next phrase. */
function fillTail(hits: BeatHit[], voices: ReadonlySet<BeatVoice>, rng: () => number, calm: number): BeatHit[] {
  const head = hits.filter((h) => h.step < 12);
  const kept = hits.filter((h) => h.step >= 12 && h.voice !== "kick" && h.voice !== "snare" && h.voice !== "rim");
  const roll: BeatVoice = voices.has("snare") ? "snare" : voices.has("rim") ? "rim" : "kick";
  // Calmer bands lean on the soft open-hat breath (kind 1) and roll more gently.
  const c = clamp01(calm);
  const r = rng();
  const soft = 1 / 3 + c * 0.5;
  const kind = r < soft ? 1 : r < soft + (1 - soft) / 2 ? 0 : 2;
  const tail: BeatHit[] = [];
  if (kind === 0) {
    // A snare roll up into the one, capped lower when calm.
    [12, 13, 14, 15].forEach((s, i) => tail.push({ step: s, voice: roll, velocity: (0.35 + i * 0.13) * (1 - c * 0.35) }));
  } else if (kind === 1) {
    // Kick drops, a backbeat, and an open hat breathing into the next bar.
    tail.push({ step: 12, voice: roll, velocity: 0.85 }, { step: 14, voice: "kick", velocity: 0.7 });
    if (voices.has("hat") || voices.has("openhat")) tail.push({ step: 14, voice: "openhat", velocity: 0.55 });
    tail.push({ step: 15, voice: roll, velocity: 0.35 });
  } else {
    // A stutter: the backbeat, then two quick ghosts.
    tail.push({ step: 12, voice: roll, velocity: 0.85 }, { step: 14, voice: roll, velocity: 0.3 }, { step: 15, voice: roll, velocity: 0.45 });
    tail.push({ step: 13, voice: "kick", velocity: 0.6 });
  }
  return [...head, ...kept.filter((h) => !tail.some((t) => t.step === h.step && t.voice === h.voice)), ...tail];
}

/**
 * The hits for bar `songBar` of the song (0 = its first bar). `energy` is the
 * intensity (0.5 = middle); `fill` marks a phrase's last bar; `settle` is the
 * stretch before the song ends. `calm` (0–1, from Focus) softens fills.
 */
export function beatBar(
  grid: BeatGrid,
  songBar: number,
  opts: { energy: number; fill: boolean; settle: boolean; rng: () => number; calm?: number; built?: boolean },
): BeatHit[] {
  const { rng } = opts;
  const offset = (songBar % grid.bars) * STEPS_PER_BAR;
  // `built`: the drums carried on from the last Song (a Segue), so every row plays from the top.
  let live = grid.rows.map((_, i) => i).filter((i) => opts.built || songBar >= entryBar(i));
  if (opts.settle && live.length > 2) live = live.slice(0, -1);
  const lift = 1 + (opts.energy - 0.5) * 0.5;
  const hits: BeatHit[] = [];
  for (const i of live) {
    const row = grid.rows[i]!;
    for (const s of row.steps) {
      const step = s - offset;
      if (step >= 0 && step < STEPS_PER_BAR) hits.push({ step, voice: row.voice, velocity: clamp01(hitVelocity(row.voice, step, rng) * lift) });
    }
    for (const s of row.ghosts) {
      const step = s - offset;
      if (step >= 0 && step < STEPS_PER_BAR) hits.push({ step, voice: row.voice, velocity: clamp01((0.2 + rng() * 0.06) * lift) });
    }
  }
  if (!opts.fill) return hits;
  const voices = new Set(live.map((i) => grid.rows[i]!.voice));
  return fillTail(hits, voices, rng, opts.calm ?? 0).map((h) => ({ ...h, velocity: clamp01(h.velocity) }));
}

/**
 * Seconds from the bar's start to a sixteenth step, swung with the band: the
 * offbeat eighth lands at `swing` of the beat (0.5 straight … 0.67 triplet),
 * and each sixteenth in between lands the same proportion through its eighth.
 */
export function stepToSeconds(step: number, bpm: number, swing: number): number {
  const beat = 60 / bpm;
  const beatStart = Math.floor(step / 4) * beat;
  const off = swing * beat; // the offbeat eighth, within the beat
  switch (step % 4) {
    case 0:
      return beatStart;
    case 1:
      return beatStart + swing * off;
    case 2:
      return beatStart + off;
    default:
      return beatStart + off + swing * (beat - off);
  }
}

export type KitChoice = "auto" | "beat" | "brushes";
export const KIT_CHOICES: readonly KitChoice[] = ["auto", "beat", "brushes"];

/** Which kit plays: brushes for ballads and a hushed band, the lo-fi kit otherwise, unless chosen. */
export function kitFor(choice: KitChoice, feel: string, energy: number): "beat" | "brushes" {
  if (choice !== "auto") return choice;
  return feel === "ballad" || energy < 0.3 ? "brushes" : "beat";
}

// --- Built-in grids ------------------------------------------------------------

const every = (from: number, by: number, bars: number) => Array.from({ length: Math.ceil((bars * STEPS_PER_BAR - from) / by) }, (_, i) => from + i * by);
const row = (voice: BeatVoice, steps: number[], ghosts: number[] = []): BeatRow => ({ voice, steps, ghosts });

/** Grids that sound good on this band: the prompt's examples, the slip's presets, and each feel's default. */
export const BUILTIN_BEATS: Record<string, { label: string; grid: BeatGrid }> = {
  "boom-bap": {
    label: "boom-bap",
    grid: {
      bars: 2,
      rows: [
        row("kick", [0, 10, 16, 19, 26]),
        row("hat", every(0, 2, 2)),
        row("snare", [4, 12, 20, 28], [7, 15, 23]),
        row("openhat", [30]),
      ],
    },
  },
  lazy: {
    label: "lazy head-nod",
    grid: {
      bars: 2,
      rows: [
        row("kick", [0, 7, 16, 26]),
        row("hat", every(0, 2, 2), [3, 11, 19, 27]),
        row("rim", [4, 12, 20, 28], [14, 30]),
        row("snare", [28]),
      ],
    },
  },
  "half-time": {
    label: "half-time",
    grid: {
      bars: 2,
      rows: [
        row("kick", [0, 14, 16]),
        row("hat", every(0, 4, 2), every(2, 4, 2)),
        row("snare", [8, 24], [15, 31]),
        row("ride", [12, 28]),
      ],
    },
  },
  bossa: {
    label: "bossa nova",
    grid: {
      bars: 2,
      rows: [
        row("kick", [0, 6, 8, 14, 16, 22, 24, 30]),
        row("hat", every(0, 2, 2)),
        row("rim", [0, 6, 12, 20, 24]),
      ],
    },
  },
  ballad: {
    label: "slow ballad",
    grid: {
      bars: 2,
      rows: [
        row("kick", [0, 16]),
        row("hat", every(0, 4, 2), every(2, 4, 2)),
        row("snare", [12, 28]),
        row("ride", [8, 24]),
      ],
    },
  },
};

/** The built-in grid for a song's feel. */
export function defaultBeatFor(feel: string): BeatGrid {
  const id = feel === "bossa" ? "bossa" : feel === "ballad" ? "ballad" : feel === "modal" ? "lazy" : "boom-bap";
  return BUILTIN_BEATS[id]!.grid;
}

// --- From the program ----------------------------------------------------------

const stepList = (v: unknown, max: number): number[] =>
  Array.isArray(v) ? [...new Set(v.filter((s): s is number => typeof s === "number" && Number.isInteger(s) && s >= 0 && s < max))].sort((a, b) => a - b) : [];

/**
 * A grid from the program or storage (or anywhere untrusted): bars of 1, 2 or
 * 4, known voices, whole steps inside the grid. Rows with nothing to play are
 * dropped; with no rows left, there's no grid (the feel's default plays).
 */
export function sanitizeBeat(raw: unknown): BeatGrid | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as { bars?: unknown; rows?: unknown };
  const bars = BEAT_BARS.find((b) => b === r.bars);
  if (!bars || !Array.isArray(r.rows)) return null;
  const max = bars * STEPS_PER_BAR;
  const rows: BeatRow[] = [];
  for (const x of r.rows.slice(0, MAX_BEAT_ROWS)) {
    const o = x as { voice?: unknown; steps?: unknown; ghosts?: unknown } | null;
    if (!o || !BEAT_VOICES.includes(o.voice as BeatVoice)) continue;
    const steps = stepList(o.steps, max);
    const ghosts = stepList(o.ghosts, max).filter((s) => !steps.includes(s));
    if (steps.length || ghosts.length) rows.push({ voice: o.voice as BeatVoice, steps, ghosts });
  }
  return rows.length ? { bars, rows } : null;
}
