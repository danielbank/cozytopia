/**
 * Scene bundles: a designer's room delivered as `scene-config.json` (a base
 * image, window panes as polygons, the lamp, something that steams, presets)
 * instead of a `room.json`. It becomes an ordinary room: the panes are where
 * weather shows (glass or open air), the lamp a lamp mark, the steaming cup a
 * steam mark. A `room.json` beside it adds what the bundle lacks (time zone,
 * place, the vibe card).
 *
 * Bundles come in six shapes so far, and all are read:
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
 *     bare `lampEmitter` beside its `lampshadePolygon`.
 *
 * Panes flagged `isGlass: false` are open air: weather shows through them,
 * but no rain beads on them. So is a pane without the flag whose id or label
 * names an open doorway.
 */

import type { RoomManifest } from "./rooms";

type Pt = { x: number; y: number } | [number, number];
type Pane = Pt[] | { id?: string; label?: string; points?: Pt[]; polygon?: Pt[]; isGlass?: boolean };

interface Anchors {
  windowPanes?: Pane[];
  lampCenter?: Pt;
  lampEmitter?: Pt;
  lamp?: { emitter?: Pt };
  teacupPoint?: Pt;
  steamOrigin?: Pt;
  steamOrigins?: Pt[];
  steam?: { origin?: Pt };
}

export interface SceneConfig extends Anchors {
  room?: { title?: string; subtitle?: string; baseImage?: string };
  scene?: Anchors & { name?: string; title?: string; subtitle?: string; baseImage?: string; imageFile?: string };
  title?: string;
  location?: string;
  name?: string;
  vantageNote?: string;
  imageFileName?: string;
  anchors?: Anchors;
}

const fraction = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1;

/** A point as [x, y] fractions, or null if it isn't one. */
function xy(p: unknown): [number, number] | null {
  const [x, y] = Array.isArray(p) ? p : p && typeof p === "object" ? [(p as { x: unknown }).x, (p as { y: unknown }).y] : [];
  return fraction(x) && fraction(y) ? [x, y] : null;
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
  const pick = <T,>(read: (from: Anchors) => T | null | undefined): T | null => read(block) ?? read(scene) ?? read(config) ?? null;
  const panes = (pick((from) => from.windowPanes) ?? [])
    .map((pane) => ({
      pts: (Array.isArray(pane) ? pane : (pane?.points ?? pane?.polygon ?? [])).map(xy),
      glass: Array.isArray(pane) || (pane?.isGlass ?? !OPEN_AIR.test(`${pane?.id ?? ""} ${pane?.label ?? ""}`)),
    }))
    .filter((p): p is { pts: [number, number][]; glass: boolean } => p.pts.length >= 3 && p.pts.every((pt) => pt !== null));
  const windows = panes.map((p) => p.pts);
  const lamp = pick((from) => xy(from.lampCenter ?? from.lampEmitter ?? from.lamp?.emitter));
  // Steam is one anchor: both cups come from wherever the first spelling is found.
  const steam = pick((from) => {
    const teacup = xy(from.teacupPoint ?? from.steamOrigins?.[0] ?? from.steam?.origin);
    const mug = xy(from.steamOrigin);
    return teacup || mug ? { teacup, mug } : null;
  });
  const teacup = steam?.teacup ?? null;
  const mug = steam?.mug ?? null;
  const still = config.room?.baseImage ?? config.scene?.baseImage ?? config.scene?.imageFile ?? config.imageFileName ?? folderImage ?? "";
  const place = config.room?.subtitle ?? config.scene?.subtitle ?? config.location ?? config.vantageNote;
  const { files: _ignored, ...rest } = overlay;
  void _ignored; // the bundle's own image is the room's still
  return {
    name: config.room?.title ?? config.scene?.name ?? config.scene?.title ?? config.title ?? config.name ?? "A designer room",
    ...(place ? { place } : {}),
    lamps: lamp ? [{ name: "lamp", x: lamp[0], y: lamp[1], kind: "warm" }] : [],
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
