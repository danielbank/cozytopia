/**
 * A Song as the band plays it: its Section plan laid out, and its own take
 * on each Vamp (the Substitutions it picked once from its seed, repeated on
 * every pass). From these come each Section's chords bar by bar, what the
 * Lead does in each bar, and the Vamp the Radio's chord strip shows.
 *
 * A listener can pin a Vamp bar to one of its options (as written, or one of
 * the Substitutions that fit it); a pin holds for the rest of the Song, on
 * every pass of that Vamp, whatever the Colour does.
 *
 * Everything here comes from the Song sheet, the Song's seed and its pins, so
 * the same record plays the same Song. Pure.
 */

/**
 * What a Vamp bar plays: the band's pick (unpinned), the bar as written, or
 * one of the structural Substitutions that fit it.
 */
export type BarChoice = "pick" | "written" | SwapKind;
type PinKind = Exclude<BarChoice, "pick">;
const PIN_KINDS: readonly PinKind[] = ["written", "tritone", "two", "backdoor", "leadin"];
/** Pinned bars, keyed `vamp:bar`. */
export type Pins = Readonly<Record<string, PinKind>>;
const pinKey = (vamp: number, bar: number) => `${vamp}:${bar}`;

/** One option for a Vamp bar, and its chords. */
export interface BarOption {
  kind: BarChoice;
  bar: Bar;
}

import {
  layoutSections,
  hookBar,
  hookVampBars,
  leadRole,
  pickPlan,
  SECTION_PLANS,
  vampBarAt,
  type PlanName,
  type Section,
} from "./arrangement";
import { chordName, playedChart, substituted, type Bar, type ChartBar } from "./chords";
import type { LeadBar } from "./motif";
import { recolourFrom, reharmVamp, swapsFor, type SwapKind } from "./reharm";
import { createRng } from "./rng";
import type { SongSheet } from "./sheet";
import type { SoloSpan } from "./song";
import { soloesAt } from "./song";
import type { Standard } from "./standards";

export interface SongPlan {
  sheet: SongSheet;
  seed: number;
  plan: PlanName;
  sections: Section[];
  /** The Standard's Vamps as written: the main one, then the second if it has one. */
  written: Bar[][];
  /** The band's own take on each Vamp: the Substitutions it picked from its seed and Colour. */
  picks: Bar[][];
  /** The bars the listener pinned. A new Song has none. */
  pins: Pins;
  /** The Vamps as this Song plays them: the band's picks, with the pinned bars in place. */
  vamps: Bar[][];
  /** The Intro plays a soft hat under the keys (otherwise no drums). */
  introHat: boolean;
  /** The Song's own dice, for the rest of its choices (the Lead's variations). */
  rng: () => number;
  /** The Focus its Section plan was picked at, and the Colour its Substitutions were first picked at. */
  focus: number;
  colour: number;
  /** The Colour it picked its Substitutions again at, if the Colour moved during it. */
  recolour?: number;
}

/**
 * What it takes to play a Song again exactly: its sheet, its seed, the Focus
 * and Colour it was planned at, and the Colour it was re-picked at, if any.
 * The same record plays the same Sections and the same Substitutions.
 */
export interface SongRecord {
  sheet: SongSheet;
  seed: number;
  focus: number;
  colour: number;
  recolour?: number;
  /** The bars pinned (older records have none). */
  pins?: Pins;
}

/** A Standard's Vamps, or its first eight bars if it has none. */
function writtenVamps(s: Standard): Bar[][] {
  const vamps = s.vamps.map((v) => [...v.bars]).filter((v) => v.length > 0);
  return vamps.length > 0 ? vamps : [s.bars.slice(0, Math.min(8, s.bars.length))];
}

/** The Song's Substitutions over each Vamp at a Colour: none under the Hook. */
function songVamps(written: readonly Bar[][], colour: number, rng: () => number): Bar[][] {
  return written.map((bars, v) => {
    const hook = v === 0 ? hookVampBars(bars.length) : new Set<number>();
    return reharmVamp(bars, colour, rng, (i) => hook.has(i));
  });
}

/** The main Vamp's bars under the Hook; the second Vamp has none. */
const hookBarsOf = (vamp: number, length: number) => (vamp === 0 ? hookVampBars(length) : new Set<number>());

/**
 * A Vamp bar's options: as written, the band's pick, and the structural
 * Substitutions that fit it. A bar under the Hook offers no Substitution.
 * Every option but the band's pick has fixed chords, so a pinned bar sounds
 * the same whatever the Colour does.
 */
function vampBarOptions(written: readonly Bar[], picks: readonly Bar[], vamp: number, b: number): BarOption[] {
  const pick = picks[b];
  const asWritten = written[b];
  if (!pick || !asWritten) return [];
  const out: BarOption[] = [
    { kind: "written", bar: asWritten },
    { kind: "pick", bar: pick },
  ];
  if (hookBarsOf(vamp, written.length).has(b)) return out;
  for (const swap of swapsFor(written, b)) out.push(swap);
  return out;
}

/**
 * Options that sound different: one with the same chords as an earlier one is
 * dropped (the band's pick wins over "as written"), but never the one chosen.
 */
export function distinctOptions(options: readonly BarOption[], chosen: BarChoice): BarOption[] {
  const sound = (o: BarOption) => o.bar.map((c) => `${c.degree}${c.quality}`).join(" ");
  const order = [...options].sort(
    (a, b) => Number(b.kind === chosen) - Number(a.kind === chosen) || Number(b.kind === "pick") - Number(a.kind === "pick"),
  );
  const seen = new Set<string>();
  const keep = new Set<BarChoice>();
  for (const o of order) {
    if (seen.has(sound(o))) continue;
    seen.add(sound(o));
    keep.add(o.kind);
  }
  return options.filter((o) => keep.has(o.kind));
}

/** Bar `b` of Vamp `vamp`'s options in this Song. */
export const barOptions = (p: SongPlan, vamp: number, b: number): BarOption[] =>
  vampBarOptions(p.written[vamp] ?? [], p.picks[vamp] ?? [], vamp, b);

/** The pins that fit: known kinds on bars that have them as an option. */
function fitPins(written: readonly Bar[][], picks: readonly Bar[][], pins: Pins | undefined): Record<string, PinKind> {
  const out: Record<string, PinKind> = {};
  for (const [k, kind] of Object.entries(pins ?? {})) {
    const m = /^(\d+):(\d+)$/.exec(k);
    if (!m || !PIN_KINDS.includes(kind)) continue;
    const v = Number(m[1]);
    const b = Number(m[2]);
    if (vampBarOptions(written[v] ?? [], picks[v] ?? [], v, b).some((o) => o.kind === kind)) out[pinKey(v, b)] = kind;
  }
  return out;
}

/** The Vamps as played: the band's picks with the pinned bars in place. */
function playedVamps(written: readonly Bar[][], picks: readonly Bar[][], pins: Pins): Bar[][] {
  return picks.map((bars, v) =>
    bars.map((bar, b) => {
      const kind = pins[pinKey(v, b)];
      return (kind && vampBarOptions(written[v]!, bars, v, b).find((o) => o.kind === kind)?.bar) || bar;
    }),
  );
}

/** The Song with `pins` (those that fit) in place of any it had. */
function withPins(p: SongPlan, pins: Pins | undefined): SongPlan {
  const fit = fitPins(p.written, p.picks, pins);
  return { ...p, pins: fit, vamps: playedVamps(p.written, p.picks, fit) };
}

/**
 * Pin bar `b` of Vamp `vamp` to `choice` for the rest of the Song, or unpin
 * it (`"pick"`, the band's pick). A choice the bar doesn't offer changes nothing.
 */
export function pinBar(p: SongPlan, vamp: number, b: number, choice: BarChoice): SongPlan {
  const key = pinKey(vamp, b);
  if ((p.pins[key] ?? "pick") === choice) return p;
  if (!barOptions(p, vamp, b).some((o) => o.kind === choice)) return p;
  const pins: Record<string, PinKind> = { ...p.pins };
  if (choice === "pick") delete pins[key];
  else pins[key] = choice;
  return withPins(p, pins);
}

/** Pins read back from storage or a Snapshot: well-formed entries only (whether they fit is checked when the Song is planned). */
export function readPins(raw: unknown): Pins | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const out: Record<string, PinKind> = {};
  for (const [k, kind] of Object.entries(raw as Record<string, unknown>).slice(0, 64)) {
    if (/^[01]:\d{1,2}$/.test(k) && PIN_KINDS.includes(kind as PinKind)) out[k] = kind as PinKind;
  }
  return Object.keys(out).length ? out : undefined;
}

/** Lay out a Song of `standard` from its sheet and seed; Focus weights the plan, Colour sets the Substitutions. */
export function planSong(standard: Standard, sheet: SongSheet, seed: number, focus: number, colour: number): SongPlan {
  const rng = createRng(seed);
  const plan = pickPlan(focus, rng());
  const written = writtenVamps(standard);
  const sections = layoutSections(SECTION_PLANS[plan], written.length);
  const introHat = rng() < 0.5;
  const picks = songVamps(written, colour, rng);
  return { sheet, seed, plan, sections, written, picks, pins: {}, vamps: picks, introHat, rng, focus, colour };
}

/**
 * The Colour moved: the Song picks its Substitutions again, and keeps them
 * from here on; pinned bars stay as pinned. The new picks come from the
 * Song's seed and the new Colour, so a Song recoloured to the same Colour
 * picks the same ones.
 */
export function recolourSong(p: SongPlan, colour: number): SongPlan {
  const rng = createRng((p.seed ^ Math.imul(Math.round(colour * 1000) + 1, 0x9e3779b1)) >>> 0);
  return withPins({ ...p, picks: songVamps(p.written, colour, rng), recolour: colour }, p.pins);
}

/** The record that plays this Song again. */
export const songRecord = (p: SongPlan): SongRecord => ({
  sheet: p.sheet,
  seed: p.seed,
  focus: p.focus,
  colour: p.colour,
  ...(p.recolour === undefined ? {} : { recolour: p.recolour }),
  ...(Object.keys(p.pins).length ? { pins: { ...p.pins } } : {}),
});

/** A Song played again from its record: the same Sections and Substitutions as when it was kept. */
export function replaySong(standard: Standard, r: SongRecord): SongPlan {
  const p = planSong(standard, r.sheet, r.seed, r.focus, r.colour);
  return withPins(r.recolour === undefined ? p : recolourSong(p, r.recolour), r.pins);
}

const vampOf = (p: SongPlan, s: Section) => Math.min(s.vamp, p.vamps.length - 1);

/** Which Vamp Section `i` loops. */
export const sectionVamp = (p: SongPlan, i: number) => vampOf(p, p.sections[i]!);

/** Which bar of its Vamp a Section's bar plays. */
export const sectionVampBar = (p: SongPlan, i: number, bar: number) => {
  const s = p.sections[i]!;
  return vampBarAt(s, bar, p.vamps[vampOf(p, s)]!.length);
};

/** Section `i`'s chords, bar by bar, as played and as written. */
export function sectionBars(p: SongPlan, i: number): { played: Bar[]; written: Bar[] } {
  const s = p.sections[i]!;
  const v = vampOf(p, s);
  const at = (bar: number) => vampBarAt(s, bar, p.vamps[v]!.length);
  return {
    played: Array.from({ length: s.bars }, (_, b) => p.vamps[v]![at(b)]!),
    written: Array.from({ length: s.bars }, (_, b) => p.written[v]![at(b)]!),
  };
}

/**
 * Section `i`'s chords after the plan changed mid-Section (a pin, a Colour
 * change): bars before `from` stay as they were (`current`: already played
 * or scheduled), the rest are as the Song now plays them.
 */
export const sectionBarsFrom = (p: SongPlan, i: number, current: readonly Bar[], from: number): Bar[] =>
  recolourFrom(current, sectionBars(p, i).played, from);

/** What the Lead does in each bar of Section `i`, with a solo where `soloSpan` puts it. */
export function sectionLeadBars(p: SongPlan, i: number, soloSpan: SoloSpan): LeadBar[] {
  const s = p.sections[i]!;
  const { played, written } = sectionBars(p, i);
  return played.map((bar, b) => ({ role: leadRole(s, b), solo: soloesAt(soloSpan, b), substituted: substituted(bar, written[b]) }));
}

/** One bar of the Vamp on the Radio's chord strip, with what it could play instead. */
export interface VampChartBar extends ChartBar {
  /** Its bar in the Vamp (0-based): names it, as its pin does. */
  bar: number;
  /** What the bar plays: the band's pick, or what it's pinned to. */
  choice: BarChoice;
  pinned: boolean;
  /** The bar never takes a Substitution: the Hook needs its chords. */
  hookBar: boolean;
  /** Its options, named in the key. */
  options: { kind: BarChoice; chords: string[] }[];
}

/** The Vamp Section `i` loops, as the Radio shows it: the bars the Hook plays over marked, the pinned ones, and each bar's options. */
export function sectionChart(p: SongPlan, i: number, key: number): VampChartBar[] {
  const s = p.sections[i]!;
  const v = vampOf(p, s);
  const hooked = new Set<number>();
  for (let b = 0; b < s.bars; b++) if (hookBar(s, b)) hooked.add(vampBarAt(s, b, p.vamps[v]!.length));
  const hookBars = hookBarsOf(v, p.written[v]!.length);
  return playedChart(p.vamps[v]!, p.written[v]!, key, (k) => hooked.has(k)).map((bar, b) => {
    const pin = p.pins[pinKey(v, b)];
    return {
      ...bar,
      bar: b,
      choice: pin ?? "pick",
      pinned: !!pin,
      hookBar: hookBars.has(b),
      options: distinctOptions(barOptions(p, v, b), pin ?? "pick").map((o) => ({
        kind: o.kind,
        chords: o.bar.map((c) => chordName(c, key)),
      })),
    };
  });
}
