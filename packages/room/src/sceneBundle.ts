/**
 * Scene bundles: a designer's room delivered as `scene-config.json` (a base
 * image, window panes as polygons, the lamp, something that steams, presets)
 * instead of a `room.json`. It becomes an ordinary room: the panes are where
 * weather shows (glass or open air), the lamp a lamp mark, the steaming cup a
 * steam mark. A `room.json` beside it adds what the bundle lacks (time zone,
 * place, the vibe card).
 *
 * Bundles come in seven shapes so far, and all are read:
 *   - a `room` block (title, baseImage), panes as [{x, y}…], `lampCenter`,
 *     `teacupPoint`;
 *   - top-level `title` / `location`, panes as {points: [[x, y]…]},
 *     `lamp.emitter`, `steamOrigin`, and no image name (the folder's image
 *     is passed in);
 *   - everything at the top level: `name` / `vantageNote` / `imageFileName`,
 *     panes as {polygon: [[x, y]…]}, `lamp.emitter` as [x, y], and
 *     `steamOrigins` as a list;
 *   - a `scene` block (name, subtitle, baseImage) beside `anchors`, panes as
 *     {id, label, points}, `lamp.emitter` as [x, y], and `steam.origin`;
 *   - everything inside one `scene` block (title, baseImage, panes as
 *     {id, label, points: [{x, y}…]}, `lamp.emitter`, `steamOrigin`);
 *   - a `scene` block (title, imageFile) beside `anchors` whose lamp is a
 *     bare `lampEmitter` beside its `lampshadePolygon`;
 *   - top-level `title` / `location` / `baseImage` beside `anchors`, panes
 *     as {id, label, points: [{x, y}…]}, the lamp's cones as
 *     `upwardStrength` / `downwardStrength`, and `steam.primary`.
 *
 * The lamp comes in as many shapes again, and all of it is read into one
 * Lamp with a Fixture and a Throw (see `lampsFrom`). Indoor secondary
 * fixtures (sconces, ceiling domes) become Lamps of their own, one per
 * Fixture.
 *
 * Panes flagged `isGlass: false` are open air: weather shows through them,
 * but no rain beads on them. So is a pane without the flag whose id or label
 * names an open doorway.
 */

import type { ManifestLamp, RoomManifest } from "./rooms";
import { fixtureOf, fixtureThrow, tintOf, translucencyOf, type Fixture, type Throw } from "./throw";

type Pt = { x: number; y: number } | [number, number];
type Pane = Pt[] | { id?: string; label?: string; points?: Pt[]; polygon?: Pt[]; isGlass?: boolean };

/** A secondary light: a sconce or a ceiling dome beside the main lamp. */
type Extra = { id?: string; kind?: string; label?: string; x?: number; y?: number; radius?: number };

/** Every spelling of a designer's lamp seen so far. */
interface BundleLamp {
  type?: string;
  style?: string;
  label?: string;
  fixtureName?: string;
  emitter?: Pt;
  shade?: Pt[];
  shadePolygon?: Pt[];
  shadeTint?: string;
  shadeTranslucency?: number;
  /** Where the cone lands, so its spread is in radians. */
  coneTarget?: Pt;
  /** Degrees, and then so is the spread. */
  aimAngle?: number;
  /** Otherwise a fraction of a half-turn. */
  coneSpread?: number;
  coneLength?: number;
  radius?: number;
  cutbackRadius?: number;
  upConeStrength?: number;
  downConeStrength?: number;
  upwardStrength?: number;
  downwardStrength?: number;
  coneUpStrength?: number;
  coneDownStrength?: number;
  upConeSpread?: number;
  upConeLength?: number;
  downConeSpread?: number;
  downConeLength?: number;
  upwardCone?: boolean | number;
  hasUpwardSpill?: boolean;
  secondaryEmitters?: Extra[];
}

interface Anchors {
  windowPanes?: Pane[];
  lampCenter?: Pt;
  lampEmitter?: Pt;
  lamp?: BundleLamp;
  lampshadePolygon?: Pt[];
  lampShadePolygon?: Pt[];
  lampConeSpread?: number;
  secondaryFixtures?: Extra[];
  teacupPoint?: Pt;
  steamOrigin?: Pt;
  steamOrigins?: Pt[];
  /** `primary` is the cup; a `secondary` (the teapot) is left out. */
  steam?: { origin?: Pt; primary?: Pt; secondary?: Pt };
}

export interface SceneConfig extends Anchors {
  room?: { title?: string; subtitle?: string; baseImage?: string };
  scene?: Anchors & { name?: string; title?: string; subtitle?: string; baseImage?: string; imageFile?: string };
  title?: string;
  location?: string;
  name?: string;
  vantageNote?: string;
  imageFileName?: string;
  baseImage?: string;
  anchors?: Anchors;
}

const fraction = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1;

/** A point as [x, y] fractions, or null if it isn't one. */
function xy(p: unknown): [number, number] | null {
  const [x, y] = Array.isArray(p) ? p : p && typeof p === "object" ? [(p as { x: unknown }).x, (p as { y: unknown }).y] : [];
  return fraction(x) && fraction(y) ? [x, y] : null;
}

const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

/** A polygon of fractions, or undefined if it isn't one. */
function poly(pts: unknown): [number, number][] | undefined {
  if (!Array.isArray(pts)) return undefined;
  const out = pts.map(xy);
  return out.length >= 3 && out.every((p) => p !== null) ? (out as [number, number][]) : undefined;
}

/**
 * The bundle's Lamps: the main lamp (named "lamp") with its Fixture, shade
 * and Throw, then one Lamp per kind of secondary fixture ("sconce",
 * "ceiling"), each with a Throw from every one of its points.
 *
 * Designers give a cone's spread in four units: radians beside a
 * `coneTarget`, degrees beside an `aimAngle`, a multiple of the Fixture's
 * usual spread beside `upwardStrength` / `downwardStrength`, and otherwise a
 * fraction of a half-turn. A reach is a fraction of the image. Anything missing comes
 * from the Fixture's usual Throw.
 */
function lampsFrom(from: Anchors): ManifestLamp[] | null {
  const l: BundleLamp = from.lamp && typeof from.lamp === "object" ? from.lamp : {};
  const at = xy(from.lampCenter ?? from.lampEmitter ?? l.emitter);
  if (!at) return null;
  const fixture = fixtureOf(l.type) ?? fixtureOf(l.style) ?? fixtureOf(l.fixtureName ?? l.label) ?? "desk";
  const base = fixtureThrow(fixture, at[0], at[1]);
  const toward = xy(l.coneTarget) ?? undefined;
  const degrees = num(l.aimAngle) !== undefined;
  const scaled = num(l.upwardStrength) !== undefined || num(l.downwardStrength) !== undefined;
  const angle = (v: number | undefined) =>
    v === undefined ? undefined : toward ? v : degrees ? (v * Math.PI) / 180 : scaled ? v * base.spread : v * Math.PI;
  const spread = angle(num(l.downConeSpread) ?? num(l.coneSpread) ?? num(from.lampConeSpread)) ?? base.spread;
  const upStrength = num(l.upConeStrength) ?? num(l.coneUpStrength) ?? num(l.upwardStrength);
  const downStrength = num(l.downConeStrength) ?? num(l.coneDownStrength) ?? num(l.downwardStrength) ?? 1;
  const upLength = num(l.upConeLength),
    downLength = num(l.downConeLength);
  const up =
    upStrength !== undefined
      ? upStrength / Math.max(0.1, downStrength)
      : upLength !== undefined && downLength
        ? upLength / downLength
        : typeof l.upwardCone === "number"
          ? l.upwardCone
          : l.upwardCone === true || l.hasUpwardSpill
            ? 0.4
            : l.upwardCone === false
              ? 0
              : base.up;
  const upSpread = angle(num(l.upConeSpread));
  const main: Throw = {
    ...base,
    ...(degrees ? { aim: (num(l.aimAngle)! * Math.PI) / 180 } : {}),
    ...(toward ? { toward } : {}),
    spread,
    reach: num(l.coneLength) ?? downLength ?? num(l.radius) ?? num(l.cutbackRadius) ?? base.reach,
    up: Math.min(1, Math.max(0, up)),
    ...(upSpread !== undefined ? { upSpread } : {}),
  };
  const shade = poly(l.shade ?? l.shadePolygon ?? from.lampshadePolygon ?? from.lampShadePolygon);
  const tint = tintOf(l.shadeTint, l.fixtureName, l.label);
  const lamps: ManifestLamp[] = [
    {
      name: "lamp",
      x: at[0],
      y: at[1],
      fixture,
      bulb: "warm",
      throws: [main],
      ...(shade ? { shade } : {}),
      ...(tint ? { tint } : {}),
      translucency: num(l.shadeTranslucency) ?? translucencyOf(l.shadeTint, l.fixtureName, l.label, l.type, l.style),
    },
  ];
  // Secondary fixtures, one Lamp per kind: the three domes are "ceiling", switched together.
  const extras = new Map<Fixture, Throw[]>();
  for (const e of [...(from.secondaryFixtures ?? []), ...(l.secondaryEmitters ?? [])]) {
    const p = xy(e);
    if (!p) continue;
    const f = fixtureOf(e.kind) ?? fixtureOf(e.label) ?? fixtureOf(e.id) ?? "sconce";
    const t = fixtureThrow(f, p[0], p[1]);
    const r = num(e.radius);
    extras.set(f, [...(extras.get(f) ?? []), r ? { ...t, reach: r * 1.5 } : t]);
  }
  for (const [f, throws] of extras) {
    const name = f === "ceiling" || f === "sconce" ? f : `${f}-light`;
    lamps.push({ name, x: throws[0]!.x, y: throws[0]!.y, fixture: f, bulb: "warm", throws, translucency: translucencyOf(f) });
  }
  return lamps;
}

/** A pane without an `isGlass` flag that's named as an opening (a balcony doorway) is open air. */
const OPEN_AIR = /\bopen\b|open-|doorway/i;

/** An object's fields that are set, so spreading it never hides a fallback. */
function stripUndefined<T extends object>(o: T | undefined): Partial<T> {
  return o && typeof o === "object" ? (Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>) : {};
}

export function manifestFromSceneConfig(config: SceneConfig, overlay: Partial<RoomManifest> = {}, folderImage?: string): RoomManifest {
  // Anchors usually sit in their own block (or inside the `scene` block);
  // anything those lack is read from the top level. Each anchor is looked up
  // in a block first, under all its spellings, so a stray top-level key never
  // beats the block.
  const block: Anchors = stripUndefined(config.anchors);
  const scene: Anchors = stripUndefined(config.scene);
  const pick = <T>(read: (from: Anchors) => T | null | undefined): T | null => read(block) ?? read(scene) ?? read(config) ?? null;
  const panes = (pick((from) => from.windowPanes) ?? [])
    .map((pane) => ({
      pts: (Array.isArray(pane) ? pane : (pane?.points ?? pane?.polygon ?? [])).map(xy),
      glass: Array.isArray(pane) || (pane?.isGlass ?? !OPEN_AIR.test(`${pane?.id ?? ""} ${pane?.label ?? ""}`)),
    }))
    .filter((p): p is { pts: [number, number][]; glass: boolean } => p.pts.length >= 3 && p.pts.every((pt) => pt !== null));
  const windows = panes.map((p) => p.pts);
  const lamps = pick(lampsFrom) ?? [];
  // Steam is one anchor: both cups come from wherever the first spelling is found.
  const steam = pick((from) => {
    const teacup = xy(from.teacupPoint ?? from.steamOrigins?.[0] ?? from.steam?.origin ?? from.steam?.primary);
    const mug = xy(from.steamOrigin);
    return teacup || mug ? { teacup, mug } : null;
  });
  const teacup = steam?.teacup ?? null;
  const mug = steam?.mug ?? null;
  const still =
    config.room?.baseImage ??
    config.scene?.baseImage ??
    config.scene?.imageFile ??
    config.imageFileName ??
    config.baseImage ??
    folderImage ??
    "";
  const place = config.room?.subtitle ?? config.scene?.subtitle ?? config.location ?? config.vantageNote;
  const { files: _ignored, ...rest } = overlay;
  void _ignored; // the bundle's own image is the room's still
  return {
    name: config.room?.title ?? config.scene?.name ?? config.scene?.title ?? config.title ?? config.name ?? "A designer room",
    ...(place ? { place } : {}),
    lamps,
    ...rest,
    files: { still },
    windows,
    // Only when some pane is open air; otherwise every window is glass.
    ...(panes.some((p) => !p.glass) ? { glass: panes.filter((p) => p.glass).map((p) => p.pts) } : {}),
    props: [
      ...(teacup ? [{ name: "teacup", x: teacup[0], y: teacup[1], kind: "steam" as const }] : []),
      ...(mug ? [{ name: "mug", x: mug[0], y: mug[1], kind: "steam" as const }] : []),
    ],
  };
}
