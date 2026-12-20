/**
 * How a Song is arranged: a Section plan (Intro · A · B · A′ · Outro and its
 * short and long cousins), which Vamp each Section loops, where the Hook
 * plays, who plays in each Section, and how intense each one is.
 *
 * A and A′ loop the Standard's main Vamp, B its second (or the main one
 * again, thinner, when it has only one). The Hook opens every A and A′ and
 * comes back four bars in; the two bars after each statement answer it. The
 * Intro is the keys on the Vamp (drums out, or a soft hat), and in the Outro
 * the players drop out one by one, ending on the Hook's first bar; its last
 * bar is the Segue's bridge bar. Pure: the engine and the tests read it.
 */

import type { PartName } from "./engine";

export type SectionName = "intro" | "A" | "B" | "A2" | "outro";

export const SECTION_LABEL: Record<SectionName, string> = { intro: "Intro", A: "A", B: "B", A2: "A′", outro: "Outro" };

export interface SectionSpec {
  name: SectionName;
  bars: number;
}

export type PlanName = "standard" | "short" | "long";

export const SECTION_PLANS: Record<PlanName, readonly SectionSpec[]> = {
  standard: [
    { name: "intro", bars: 4 },
    { name: "A", bars: 8 },
    { name: "B", bars: 8 },
    { name: "A2", bars: 8 },
    { name: "outro", bars: 4 },
  ],
  short: [
    { name: "intro", bars: 2 },
    { name: "A", bars: 8 },
    { name: "A2", bars: 8 },
    { name: "outro", bars: 2 },
  ],
  long: [
    { name: "intro", bars: 4 },
    { name: "A", bars: 8 },
    { name: "B", bars: 8 },
    { name: "A2", bars: 8 },
    { name: "B", bars: 4 },
    { name: "A2", bars: 8 },
    { name: "outro", bars: 4 },
  ],
};

const clamp01 = (n: number) => Math.min(1, Math.max(0, Number.isFinite(n) ? n : 0.5));

/**
 * How likely each plan is at a Focus (0 lively … 1 deep): the standard plan
 * most often; deep focus leans to the short plan (no B), lively to the long one.
 */
export function planWeights(focus: number): Record<PlanName, number> {
  const f = clamp01(focus);
  return { standard: 0.55, short: 0.1 + 0.4 * f, long: 0.4 - 0.35 * f };
}

/** The plan a Song plays, from one roll `r` (0–1) of its seed. */
export function pickPlan(focus: number, r: number): PlanName {
  const w = planWeights(focus);
  const names = Object.keys(w) as PlanName[];
  const total = names.reduce((s, n) => s + w[n], 0);
  let x = clamp01(r) * total;
  for (const n of names) {
    x -= w[n];
    if (x < 0) return n;
  }
  return "standard";
}

/** One Section of a Song as laid out. */
export interface Section {
  name: SectionName;
  bars: number;
  /** The Song bar it starts on. */
  start: number;
  /** Which of the Standard's Vamps it loops: 0 the main one, 1 the second. */
  vamp: 0 | 1;
  /** B on a one-Vamp Standard: the main Vamp again, thinner (no hats, kick only, keys up an octave). */
  thin: boolean;
}

/** The plan laid out bar by bar, for a Standard with `vampCount` Vamps. */
export function layoutSections(plan: readonly SectionSpec[], vampCount: number): Section[] {
  let start = 0;
  return plan.map(({ name, bars }) => {
    const second = name === "B" && vampCount > 1;
    const section: Section = { name, bars, start, vamp: second ? 1 : 0, thin: name === "B" && !second };
    start += bars;
    return section;
  });
}

export const songBars = (sections: readonly Section[]) => sections.reduce((n, s) => n + s.bars, 0);

const mod = (n: number, m: number) => ((n % m) + m) % m;

/**
 * Which bar of its Vamp a Section's bar plays. Most Sections loop the Vamp
 * from its top. The Intro ends on the Vamp's last bar, so it turns around
 * into the A. The Outro is a tag: its last bar before the bridge bar is the
 * Vamp's first, under the Hook's first bar.
 */
export function vampBarAt(section: Pick<Section, "name" | "bars">, bar: number, vampLength: number): number {
  const len = Math.max(1, vampLength);
  if (section.name === "intro") return mod(bar - section.bars, len);
  if (section.name === "outro") return mod(bar - (section.bars - 2), len);
  return mod(bar, len);
}

/**
 * What the Lead does in a bar: `hook` (the Motif exactly as written, two
 * bars), `answer` (it varies the Motif), `free` (a looser variation), or
 * `hook-start` (the Hook's first bar alone, closing the Outro). Null: it rests
 * (the Intro, and the Outro's bridge bar).
 */
export type LeadRole = "hook" | "answer" | "free" | "hook-start" | null;

export function leadRole(section: Pick<Section, "name" | "bars">, bar: number): LeadRole {
  switch (section.name) {
    case "A":
    case "A2":
      return bar % 4 < 2 ? "hook" : "answer";
    case "B":
      return "free";
    case "intro":
      return null;
    case "outro":
      if (bar === section.bars - 2) return "hook-start";
      if (bar >= section.bars - 1) return null;
      return "free";
  }
}

/** Whether the Hook (or its first bar) plays in a Section's bar. */
export const hookBar = (section: Pick<Section, "name" | "bars">, bar: number) => {
  const r = leadRole(section, bar);
  return r === "hook" || r === "hook-start";
};

/** The main Vamp's bars that ever sit under the Hook: they never take a Substitution. */
export function hookVampBars(vampLength: number): Set<number> {
  const out = new Set<number>();
  for (const s of [
    { name: "A", bars: 8 },
    { name: "outro", bars: 4 },
    { name: "outro", bars: 2 },
  ] as const) {
    for (let b = 0; b < s.bars; b++) if (hookBar(s, b)) out.add(vampBarAt(s, b, vampLength));
  }
  return out;
}

/** How the drums play in a Section's bar. */
type DrumTexture = "full" | "hat" | "kick" | "none";

export interface Texture {
  /** Players who sit this bar out. */
  out: PartName[];
  drums: DrumTexture;
  /** Semitones the keys move up (an octave for a thin B). */
  keysUp: number;
}

/** In the Outro the players drop out in this order, one a bar. */
const OUTRO_DROPS: PartName[] = ["drums", "bass"];

/**
 * Who plays in a Section's bar. The Intro is the keys alone, with a soft hat
 * if `introHat`. A thin B drops the hats and snare and lifts the keys an
 * octave. The Outro drops the drums, then the bass, leaving the keys and
 * the Lead.
 */
export function textureAt(section: Pick<Section, "name" | "bars" | "thin">, bar: number, introHat: boolean): Texture {
  if (section.name === "intro") return { out: ["bass", "lead"], drums: introHat ? "hat" : "none", keysUp: 0 };
  if (section.name === "outro") {
    const out = OUTRO_DROPS.slice(0, Math.min(OUTRO_DROPS.length, bar + 1));
    return { out, drums: out.includes("drums") ? "none" : "full", keysUp: 0 };
  }
  if (section.thin) return { out: [], drums: "kick", keysUp: 12 };
  return { out: [], drums: "full", keysUp: 0 };
}

/**
 * Each Section's intensity, as an offset from the band's setting: low in the
 * Intro, middling in A, a dip in B, the peak in A′, falling through the Outro.
 */
export function sectionLift(section: Pick<Section, "name" | "bars">, bar: number): number {
  switch (section.name) {
    case "intro":
      return -0.2;
    case "A":
      return 0;
    case "B":
      return -0.08;
    case "A2":
      return 0.12;
    case "outro":
      return -0.05 - 0.2 * (section.bars > 1 ? bar / (section.bars - 1) : 1);
  }
}
