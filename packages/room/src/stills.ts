/**
 * Stills: the designer's rooms, registered from `public/rooms/` at runtime.
 * A Scene that names a room we don't have gets the Kyiv study alcove, the
 * default room (never a stand-in drawing).
 */

import type { RoomEntry } from "./rooms";
import type { SceneState } from "./store";
import type { PaintedSky } from "./sky";
import { lampMark, type LampMark } from "./throw";

/** The room a Scene gets when it names one we don't have. */
const DEFAULT_ROOM = "kyiv-study-alcove";

export interface StillAsset {
  /** Window glass as polygons of fractions, drawn into a mask on first use (when there's no mask image). */
  windows?: [number, number][][];
  /** Marked props, e.g. a teacup that steams. */
  props?: Record<string, { x: number; y: number; kind: "steam" }>;
  /** The glass panes among `windows`, when some are open air (drawn into `dropMask`). */
  glass?: [number, number][][];
  /** Where rain beads, when that isn't the whole window mask. */
  dropMask?: string | null;
  /** The still's pixel size, when known (a polygon mask is drawn in its shape). */
  size?: [number, number];
  still: string;
  /** B/W window mask (single-image rooms). Null for two-layer rooms. */
  mask: string | null;
  /** Two-layer rooms: what's outside, drawn under the room PNG. */
  view?: string | null;
  /** Lamps marked on the Still, as fractions of its size. */
  lamps: Record<string, LampMark>;
  /** Where open sky shows through the Windows: polygons of fractions, filled even-odd. */
  sky?: [number, number][][];
  /** The Sky cut to the window glass, as a B/W mask (drawn on first use). */
  skyMask?: string | null;
  /** What the Still's own image already shows in its Sky. */
  paintedSky?: PaintedSky;
  /** How many stars its clear night sky shows, 0–1. */
  stars?: number;
  /** What stands in front of the glass (a lampshade, a chair): polygons cut out of the masks, so they stay dry. */
  dry?: [number, number][][];
}

/** Designer rooms registered at runtime (from `public/rooms/`), by id. */
const registered = new Map<string, StillAsset>();

/** Make designer rooms available to `Scene` by their folder id. */
export function registerRooms(rooms: readonly RoomEntry[]): void {
  for (const r of rooms) {
    if (!r.manifest || !r.urls.still) continue;
    registered.set(r.id, {
      still: r.urls.still,
      mask: r.urls.mask ?? null,
      view: r.urls.view ?? null,
      lamps: Object.fromEntries((r.manifest.lamps ?? []).map((l) => [l.name, lampMark(l)])),
      windows: r.manifest.windows,
      props: Object.fromEntries((r.manifest.props ?? []).map((p) => [p.name, { x: p.x, y: p.y, kind: p.kind }])),
      glass: r.manifest.glass,
      size: r.size,
      sky: r.manifest.sky,
      paintedSky: r.manifest.paintedSky,
      stars: r.manifest.stars,
    });
  }
}

/**
 * Before the rooms are registered (they are, before any Scene mounts), the
 * default room is known only by its image and its lamp and cup, with no
 * windows yet, so no weather.
 */
const DEFAULT_FALLBACK: StillAsset = {
  still: `/rooms/${DEFAULT_ROOM}/base-scene.jpg`,
  mask: null,
  lamps: { lamp: lampMark({ x: 0.406, y: 0.576, fixture: "desk" }) },
  props: { teacup: { x: 0.391, y: 0.754, kind: "steam" } },
};

/** The asset for a room id: a registered designer room, or the default room (Kyiv). */
function resolve(id: string): StillAsset {
  return registered.get(id) ?? registered.get(DEFAULT_ROOM) ?? DEFAULT_FALLBACK;
}

/** A registered designer room by id; any other id gets the default room. */
export function loadStill(id: string): StillAsset {
  return withMasks(resolve(id));
}

/** Draw a Still's masks from its polygons, once (a designer room's, or a painted one's). */
export function withMasks(a: StillAsset): StillAsset {
  // Window polygons instead of a mask image: draw the mask once (white glass on black).
  if (!a.mask && !a.view && a.windows?.length && typeof document !== "undefined") {
    a.mask = polygonMask(a.windows, a.size, a.dry);
  }
  if (a.glass && a.dropMask === undefined && typeof document !== "undefined") {
    a.dropMask = polygonMask(a.glass, a.size, a.dry);
  }
  if (a.sky?.length && a.windows?.length && a.skyMask === undefined && typeof document !== "undefined") {
    a.skyMask = skyMask(a.windows, a.sky, a.size, a.dry);
  }
  return a;
}

/** Trace polygons of fractions onto `g` as one path. */
function tracePolygons(g: CanvasRenderingContext2D, polys: [number, number][][], w: number, h: number) {
  g.beginPath();
  for (const poly of polys) {
    poly.forEach(([x, y], i) => (i ? g.lineTo(x * w, y * h) : g.moveTo(x * w, y * h)));
    g.closePath();
  }
}

/** The Sky (even-odd, so a flag inside it is a hole) cut to the window glass: white sky on black. */
function skyMask(windows: [number, number][][], sky: [number, number][][], size?: [number, number], dry?: [number, number][][]): string {
  const [w, h] = maskSizeFor(size);
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d")!;
  g.fillStyle = "#fff";
  tracePolygons(g, sky, w, h);
  g.fill("evenodd");
  g.globalCompositeOperation = "destination-in";
  tracePolygons(g, windows, w, h);
  g.fill();
  cutDry(g, dry, w, h);
  // Under the sky, black.
  g.globalCompositeOperation = "destination-over";
  g.fillStyle = "#000";
  g.fillRect(0, 0, w, h);
  return c.toDataURL("image/png");
}

/** What the Room canvas needs from a Still. */
export function sceneOf(a: StillAsset): SceneState {
  return {
    still: a.still,
    mask: a.mask,
    view: a.view ?? null,
    marks: a.lamps,
    props: a.props ?? {},
    dropMask: a.dropMask ?? null,
    skyMask: a.skyMask ?? null,
    paintedSky: a.paintedSky,
    stars: a.stars,
  };
}

const WARM_ROOMS = 3;
const warm = new Map<string, { ready: Promise<void>; images: HTMLImageElement[] }>();

/**
 * Fetch and decode a room's images before its Scene mounts, so the room is on
 * screen as soon as its statement is written. Resolves when they're ready, or
 * after `timeoutMs` (a slow network never holds the room back for long).
 */
export function preloadStill(id: string, timeoutMs = 1500): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  return preloadAsset(resolve(id), timeoutMs);
}

/** Fetch and decode a Still's images (a designer room's or a painted one's), as `preloadStill`. */
export function preloadAsset(a: StillAsset, timeoutMs = 1500): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  const urls = [a.still, a.view].filter((u): u is string => !!u);
  const key = urls.join("|");
  let entry = warm.get(key);
  if (entry) warm.delete(key); // re-added below, as the most recent
  if (!entry) {
    // The images are kept, so the decoded room stays in memory for the canvas.
    const images = urls.map(roomImage);
    entry = { ready: Promise.all(images.map((img) => img.decode().catch(() => undefined))).then(() => undefined), images };
  }
  warm.set(key, entry);
  // Keep the last few rooms decoded (going back is instant), not every room ever visited (about 4 MB each).
  while (warm.size > WARM_ROOMS) warm.delete(warm.keys().next().value!);
  return Promise.race([entry.ready, new Promise<void>((r) => setTimeout(r, timeoutMs))]);
}

/**
 * The size to draw a polygon mask at: 1600 wide, in the still's shape. The
 * Room canvas stretches any mask onto the still, but the glass highlight is a
 * CSS mask sized to cover the screen like the still, so the shapes must match.
 */
export function maskSizeFor(size: readonly [number, number] | undefined): [number, number] {
  const [sw, sh] = size ?? [0, 0];
  if (!(sw > 0 && sh > 0)) return [1600, 900];
  return [1600, Math.max(1, Math.round((1600 * sh) / sw))];
}

/** A B/W mask from window polygons (fractions of the image), in the still's shape. */
function polygonMask(windows: [number, number][][], size?: [number, number], dry?: [number, number][][]): string {
  const [w, h] = maskSizeFor(size);
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d")!;
  g.fillStyle = "#000";
  g.fillRect(0, 0, w, h);
  g.fillStyle = "#fff";
  for (const pane of windows) {
    g.beginPath();
    pane.forEach(([x, y], i) => (i ? g.lineTo(x * w, y * h) : g.moveTo(x * w, y * h)));
    g.closePath();
    g.fill();
  }
  if (dry?.length) {
    g.fillStyle = "#000";
    tracePolygons(g, dry, w, h);
    g.fill("nonzero");
  }
  return c.toDataURL("image/png");
}

/** Cut what stands in front of the glass out of a mask drawn on transparency. */
function cutDry(g: CanvasRenderingContext2D, dry: [number, number][][] | undefined, w: number, h: number) {
  if (!dry?.length) return;
  g.save();
  g.globalCompositeOperation = "destination-out";
  tracePolygons(g, dry, w, h);
  g.fill("nonzero");
  g.restore();
}

/** An image for the Room canvas: one from another origin (the Still store) loads with CORS, so the canvas stays readable. */
export function roomImage(url: string): HTMLImageElement {
  const img = new Image();
  // Resolved against the document's base: in an MCP host's frame, even `/rooms/...` is another origin.
  if (new URL(url, document.baseURI).origin !== location.origin) img.crossOrigin = "anonymous";
  img.src = url;
  return img;
}
