/**
 * A Lamp's Throw: the light it sends into the room, with a direction and a
 * spread, cut off at its shade and fading with distance. This file holds the
 * Lamp's vocabulary (Fixture, Bulb), the usual Throw for each Fixture, and
 * the light a Throw lends to a point (for steam and rain beads). It's all
 * pure, so the Room canvas only draws.
 *
 * Positions are fractions of the Still. A Throw's reach is a fraction of the
 * Still's longer side, so a lamp lights the same share of the room however
 * the Still is framed.
 */

import type { Rgb } from "./ambience";

export const BULBS = ["warm", "cool", "flame"] as const;
export type Bulb = (typeof BULBS)[number];

export const FIXTURES = ["desk", "floor", "pendant", "sconce", "ceiling", "candle"] as const;
export type Fixture = (typeof FIXTURES)[number];

/** The light itself, by Bulb. */
export const BULB_RGB: Record<Bulb, Rgb> = { warm: [255, 190, 120], cool: [170, 200, 255], flame: [255, 158, 78] };

/**
 * A Bulb from what a program, a Snapshot or a room file says. "candle" is
 * the Bulb's old name for a flame.
 */
export function bulbOf(v: unknown): Bulb | null {
  if (v === "candle") return "flame";
  return BULBS.includes(v as Bulb) ? (v as Bulb) : null;
}

/** A Fixture from a designer's lamp type or style. Table-lamp styles are all desk. */
export function fixtureOf(v: unknown): Fixture | null {
  if (typeof v !== "string") return null;
  const s = v.toLowerCase();
  if (FIXTURES.includes(s as Fixture)) return s as Fixture;
  // A bare "lantern" may hang or stand: the label says which.
  if (s === "lantern") return null;
  if (/pendant|hanging|(silk|paper|tassel).*lantern/.test(s)) return "pendant";
  if (/sconce|wall/.test(s)) return "sconce";
  if (/dome|ceiling|chandelier/.test(s)) return "ceiling";
  if (/floor|standing/.test(s)) return "floor";
  if (/candle/.test(s)) return "candle";
  if (/table|desk|banker|mosaic|filigree|lantern|lamp/.test(s)) return "desk";
  return null;
}

export interface Throw {
  /** Where the light leaves the Lamp, as fractions of the Still. */
  x: number;
  y: number;
  /** Which way the main cone points, in radians on screen (0 right, π/2 straight down). */
  aim: number;
  /** Where the main cone points instead, when the designer marked where it lands (fractions); overrides `aim` and `reach`. */
  toward?: [number, number];
  /** Half the main cone's angle, in radians. π or more: light in every direction (a flame). */
  spread: number;
  /** How far the light goes, as a fraction of the Still's longer side. */
  reach: number;
  /** The weaker cone out of the shade's other end, 0 (none) to 1 (as strong as the main one). */
  up: number;
  /** Half the up cone's angle, when it differs from the main one's. */
  upSpread?: number;
}

/** A Lamp as the Still marks it. */
export interface LampMark {
  x: number;
  y: number;
  fixture: Fixture;
  /** The Bulb it has until a program or the user picks another. */
  bulb: Bulb;
  throws: Throw[];
  /** The shade's outline, as fractions of the Still; it glows when the Lamp is lit. */
  shade?: [number, number][];
  /** The shade's own colour when lit; absent, the Bulb's. */
  tint?: Rgb;
  /** How much light comes through the shade, 0 (metal) to 1 (thin paper). */
  translucency: number;
}

const DOWN = Math.PI / 2;
const deg = (d: number) => (d * Math.PI) / 180;

/** Each Fixture's usual Throw, for a Lamp marked with only a point. */
const FIXTURE_THROW: Record<Fixture, Pick<Throw, "spread" | "reach" | "up">> = {
  desk: { spread: deg(55), reach: 0.42, up: 0.3 },
  floor: { spread: deg(50), reach: 0.5, up: 0.6 },
  pendant: { spread: deg(62), reach: 0.55, up: 0.15 },
  sconce: { spread: deg(38), reach: 0.24, up: 0.9 },
  ceiling: { spread: deg(70), reach: 0.45, up: 0 },
  candle: { spread: Math.PI, reach: 0.2, up: 0 },
};

/** The usual Throw for a Fixture at a point. */
export function fixtureThrow(fixture: Fixture, x: number, y: number): Throw {
  return { x, y, aim: DOWN, ...FIXTURE_THROW[fixture] };
}

/** Spreads are kept between a narrow spot and a wide wash. A flame lights all round. */
const clampSpread = (s: number) => (s >= Math.PI ? Math.PI : Math.min(deg(77), Math.max(deg(20), s)));

/** A shade's own colour, from the designer's tint name or the words in the lamp's name. */
export function tintOf(...names: (string | undefined)[]): Rgb | undefined {
  const s = names.filter(Boolean).join(" ").toLowerCase();
  if (/emerald|green/.test(s)) return [110, 210, 130];
  if (/amber|bohemian/.test(s)) return [255, 160, 70];
  if (/stained/.test(s)) return [245, 170, 100];
  if (/brass|copper/.test(s) && /pierced|filigree/.test(s)) return [255, 178, 96];
  if (/paper|bamboo|rice/.test(s)) return [255, 218, 168];
  if (/silk|fabric|linen|woven/.test(s)) return [255, 202, 150];
  if (/ph-|layered|opal|white/.test(s)) return [255, 228, 196];
  return undefined;
}

/**
 * How much a shade lets through, from what it's made of (as its name says).
 * A metal word alone doesn't make a shade metal: "brass desk lamp" is
 * usually a brass base under a fabric shade.
 */
export function translucencyOf(...names: (string | undefined)[]): number {
  const s = names.filter(Boolean).join(" ").toLowerCase();
  if (/glass|paper|bamboo|silk|fabric|linen|woven|ceramic|mosaic|murano|talavera|opal|ph-/.test(s)) return 0.9;
  if (/pierced|filigree|lantern/.test(s)) return 0.6;
  return 0.8;
}

// --- In pixels: where the light falls ---------------------------------------

type Box = { x: number; y: number; w: number; h: number };

/** A Throw placed on screen: everything in pixels. */
export interface PlacedThrow {
  x: number;
  y: number;
  aim: number;
  spread: number;
  reach: number;
  up: number;
  upSpread: number;
}

/** A Throw on the Still as it's framed on screen. */
export function placeThrow(t: Throw, r: Box): PlacedThrow {
  const x = r.x + t.x * r.w,
    y = r.y + t.y * r.h;
  const long = Math.max(r.w, r.h);
  let aim = t.aim,
    reach = t.reach * long;
  if (t.toward) {
    const dx = r.x + t.toward[0] * r.w - x,
      dy = r.y + t.toward[1] * r.h - y;
    const d = Math.hypot(dx, dy);
    // The marked spot is the heart of the pool; the light carries on past it.
    if (d > 1) {
      aim = Math.atan2(dy, dx);
      reach = Math.max(reach, d * 1.9);
    }
  }
  const spread = clampSpread(t.spread);
  return { x, y, aim, spread, reach, up: t.up, upSpread: clampSpread(t.upSpread ?? spread * 0.8) };
}

/** How far the up cone carries, as a share of the main cone's reach. */
export const UP_REACH = 0.55;
/** The soft edge either side of a cone, in radians (it widens with distance, as a penumbra does). */
export const EDGE = 0.2;

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

/** Distance falloff: bright near the Lamp, nothing at its reach. */
export const falloff = (d: number, reach: number) => Math.pow(clamp01(1 - d / reach), 1.5);

/** 1 inside a cone, 0 outside, with a soft edge. */
function inCone(angleOff: number, spread: number): number {
  if (spread >= Math.PI) return 1;
  const a = Math.abs(angleOff);
  return clamp01((spread + EDGE - a) / (2 * EDGE));
}

/** The smallest angle between two directions. */
const angleBetween = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

/** How much of a Throw reaches a point on screen, 0–1. */
export function throwAt(px: number, py: number, t: PlacedThrow): number {
  const dx = px - t.x,
    dy = py - t.y;
  const d = Math.hypot(dx, dy);
  if (d < 1e-6) return 1;
  const dir = Math.atan2(dy, dx);
  const main = inCone(angleBetween(dir, t.aim), t.spread) * falloff(d, t.reach);
  const up = t.up > 0 ? t.up * inCone(angleBetween(dir, t.aim + Math.PI), t.upSpread) * falloff(d, t.reach * UP_REACH) : 0;
  return clamp01(main + up);
}

/**
 * The light lit Lamps lend a point (steam over a cup, a bead on the glass):
 * their Bulbs' colours weighted by how much of each Throw reaches it, and
 * how much of that to use (0 where no Throw reaches).
 */
export function lightAt(
  px: number,
  py: number,
  lamps: readonly { rgb: Rgb; power: number; throws: readonly PlacedThrow[] }[],
): { rgb: Rgb; amount: number } {
  let sum = 0;
  const acc: Rgb = [0, 0, 0];
  for (const l of lamps) {
    const p = Number.isFinite(l.power) ? clamp01(l.power) : 0;
    if (p <= 0) continue;
    let reach = 0;
    for (const t of l.throws) reach = Math.max(reach, throwAt(px, py, t));
    const w = p * reach;
    sum += w;
    for (let i = 0; i < 3; i++) acc[i] = acc[i]! + l.rgb[i]! * w;
  }
  if (sum <= 0) return { rgb: [255, 255, 255], amount: 0 };
  return { rgb: [acc[0] / sum, acc[1] / sum, acc[2] / sum], amount: clamp01(sum) };
}

/**
 * How strongly the Throw shows at this darkness (0 day, 1 night): faint but
 * there at noon, full at night. The shade's own glow shows more by day.
 */
export const throwStrength = (darkness: number) => 0.22 + 0.78 * clamp01(darkness);
export const shadeStrength = (darkness: number) => 0.5 + 0.5 * clamp01(darkness);

/** A Lamp as a room file gives it: a point, and whatever else it says. */
export interface LampSpec {
  x: number;
  y: number;
  fixture?: Fixture;
  bulb?: Bulb;
  /** The Bulb's old name; "candle" is a flame (and, on a Still, a candle). */
  kind?: string;
  throws?: Throw[];
  shade?: [number, number][];
  tint?: Rgb;
  translucency?: number;
}

/** A Lamp mark from a room file's Lamp, with the Fixture's usual Throw for whatever it leaves out. */
export function lampMark(l: LampSpec): LampMark {
  const fixture = l.fixture ?? (l.kind === "candle" ? "candle" : "desk");
  const bulb = l.bulb ?? bulbOf(l.kind) ?? (fixture === "candle" ? "flame" : "warm");
  return {
    x: l.x,
    y: l.y,
    fixture,
    bulb,
    throws: l.throws?.length ? l.throws : [fixtureThrow(fixture, l.x, l.y)],
    ...(l.shade ? { shade: l.shade } : {}),
    ...(l.tint ? { tint: l.tint } : {}),
    translucency: l.translucency ?? (fixture === "candle" ? 1 : 0.7),
  };
}
