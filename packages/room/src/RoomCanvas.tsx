"use client";

/**
 * The Room: one Canvas 2D that draws the Still and every Overlay.
 *
 * - Room Overlays (full-screen): time-of-day tint (multiply), each Lamp's
 *   Throw (light with a direction and a spread, added to the Still in the
 *   Still's own colours, with its shade glowing and a small bloom at the
 *   bulb), film grain (not on touch screens, to save battery), vignette.
 * - Weather Overlays (rain, snow): drawn on an offscreen layer and cut to the
 *   Window **mask** mapped through the Still's cover transform. No Window →
 *   no weather.
 *
 * Two delivery formats:
 *   - **single image + mask**: the Still, then weather cut by a B/W mask
 *     (white = glass; luminance becomes alpha);
 *   - **two layers**: the view, then the room PNG on top; the room's
 *     transparent glass *is* the mask (inverse alpha), so weather cut by it
 *     lands between the two.
 * Masks are feathered a few pixels at load (anti-aliasing, softer seams).
 *
 * Night is graded in two parts: the view through the glass (a multiply and a
 * sky gradient) and the room (a dark blue laid over everything but the glass,
 * carved back where each lit lamp's Throw falls). Steam rises from marked cups; rain beads on glass panes.
 * The decisions are pure functions in `ambience.ts`; this file only draws.
 * With reduced motion, steam is a still haze, beads stay put and nothing
 * pulses.
 *
 * Every value eases toward the store's target, so Overlays fade in as their
 * statements arrive and later changes glide instead of jumping.
 */

import { useEffect, useRef } from "react";
import { REDUCED_MOTION_QUERY } from "./media";
import { drawingHeld, onDrawingChange } from "./drawing";
import { darknessAt, roomDarkAt, steamLook, viewGradeAt, type Rgb } from "./ambience";
import { glassColumns, glassMapFrom, setGlass, type GlassMap } from "./glass";
import { frameStill, keepSpans, type Band, type Frame, type Span } from "./framing";
import { drawStars, drawVeil, skyLook, starField, veilTexture } from "./sky";
import { setRoomSpots, setStillRect } from "./stillRect";
import { chromeBand } from "./chromeBand";
import { useRoomStore, type LampState } from "./store";
import { cloudCover } from "./vibeSettings";
import { vibeStore } from "./vibe";
import { roomImage } from "./stills";
import { BULB_RGB, EDGE, UP_REACH, bulbOf, falloff, lightAt, placeThrow, shadeStrength, throwStrength, type PlacedThrow } from "./throw";

interface Drop {
  x: number;
  y: number;
  len: number;
  speed: number;
  depth: number;
}
interface Flake {
  x: number;
  y: number;
  r: number;
  speed: number;
  phase: number;
}
/** A bead of rain on the glass, in fractions of the glass's bounding box. */
interface Bead {
  x: number;
  y: number;
  r: number;
  slides: boolean;
  speed: number;
  stuck: number;
  wob: number;
  age: number;
  life: number;
  trail: number[];
}
type Box = { x: number; y: number; w: number; h: number };

/** Stars for a room that doesn't say how many: the middle of the range. */
const DEFAULT_STARS = 0.5;
const MAX_DROPS = 700;
const MAX_FLAKES = 380;
const MAX_BEADS = 120;
const TRAIL = 14;

/** How bright a Throw's light is at its heart, before the hour scales it. */
const LIGHT_GAIN = 1.8;
/** How much of the room's dark a Throw clears at its heart. */
const CARVE = 0.85;
/** Gradient stops along a cone's length and across its edge: enough that no step shows. */
const FALL_STOPS = 24;
const EDGE_STOPS = 12;

/** A lit Lamp on screen this frame. */
interface Lit {
  rgb: Rgb;
  /** Level × flicker. */
  power: number;
  /** The eased level alone: the kept dark and light are drawn at this, and the flicker goes on as they're shown. */
  level: number;
  throws: PlacedThrow[];
  shade: [number, number][] | null;
  shadeRgb: Rgb;
  translucency: number;
}

/** Time-of-day tint: night blue → dawn rose → none → golden amber → dusk violet. */
const TINT_KEYS: { h: number; rgb: [number, number, number]; a: number }[] = [
  { h: 0, rgb: [40, 52, 110], a: 0.55 },
  { h: 5, rgb: [55, 60, 120], a: 0.45 },
  { h: 6.5, rgb: [235, 150, 150], a: 0.25 },
  { h: 9, rgb: [255, 240, 220], a: 0.05 },
  { h: 15, rgb: [255, 245, 230], a: 0 },
  { h: 18, rgb: [255, 170, 80], a: 0.3 },
  { h: 20, rgb: [150, 90, 170], a: 0.35 },
  { h: 22, rgb: [50, 55, 115], a: 0.5 },
  { h: 24, rgb: [40, 52, 110], a: 0.55 },
];

function tintAt(hour: number): { rgb: [number, number, number]; a: number } {
  const h = ((hour % 24) + 24) % 24;
  for (let i = 0; i < TINT_KEYS.length - 1; i++) {
    const a = TINT_KEYS[i]!,
      b = TINT_KEYS[i + 1]!;
    if (h >= a.h && h <= b.h) {
      const t = (h - a.h) / (b.h - a.h || 1);
      const m = (x: number, y: number) => x + (y - x) * t;
      return { rgb: [m(a.rgb[0], b.rgb[0]), m(a.rgb[1], b.rgb[1]), m(a.rgb[2], b.rgb[2])], a: m(a.a, b.a) };
    }
  }
  return { rgb: TINT_KEYS[0]!.rgb, a: TINT_KEYS[0]!.a };
}

/**
 * Daylight: how much the sun brightens the room, 0 at night, 1 around 12:30.
 * The tint above only ever darkens (multiply); this is the part that makes a
 * noon room feel bright.
 */
function daylightAt(hour: number): number {
  const h = ((hour % 24) + 24) % 24;
  const x = Math.max(0, 1 - Math.abs(h - 12.5) / 5.5); // 7:00 → 0, 12:30 → 1, 18:00 → 0
  return x * x * (3 - 2 * x); // smoothstep: no visible edge at dawn or dusk
}

/**
 * Build a weather mask canvas: opaque where weather may fall.
 *   "luminance": a B/W mask image (white glass → opaque);
 *   "inverse-alpha": a room PNG (transparent glass → opaque).
 * The result is feathered a few pixels.
 */
function loadMask(url: string, mode: "luminance" | "inverse-alpha", done: (c: HTMLCanvasElement) => void, failed?: () => void) {
  const img = new Image();
  img.onerror = () => failed?.();
  img.onload = () => {
    const c = document.createElement("canvas");
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    const g = c.getContext("2d")!;
    g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height);
    for (let i = 0; i < d.data.length; i += 4) {
      const a = mode === "luminance" ? (d.data[i]! + d.data[i + 1]! + d.data[i + 2]!) / 3 : 255 - d.data[i + 3]!;
      d.data[i] = d.data[i + 1] = d.data[i + 2] = 255;
      d.data[i + 3] = a;
    }
    g.putImageData(d, 0, 0);
    const f = document.createElement("canvas");
    f.width = c.width;
    f.height = c.height;
    const fg = f.getContext("2d")!;
    fg.filter = `blur(${Math.max(1.5, c.width / 900)}px)`;
    fg.drawImage(c, 0, 0);
    done(f);
  };
  // Read back with getImageData, so a mask from another origin (an MCP host's frame) must load with CORS.
  if (new URL(url, document.baseURI).origin !== location.origin) img.crossOrigin = "anonymous";
  img.src = url;
}

/** The bounding box of a mask's opaque part, as fractions of its size (null if it's empty). */
/**
 * A tiny copy of the room (the view under it, for a two-layer room), so that
 * stretched to fill the screen it reads as a soft blur. Halving in steps keeps
 * it smooth; a canvas filter would be simpler but older iOS Safari ignores it.
 */
function blurredBackdrop(still: HTMLImageElement, view: HTMLImageElement | null): HTMLCanvasElement {
  let w = still.naturalWidth,
    h = still.naturalHeight;
  let src = document.createElement("canvas");
  src.width = w;
  src.height = h;
  const g = src.getContext("2d")!;
  if (view) g.drawImage(view, 0, 0, w, h);
  g.drawImage(still, 0, 0, w, h);
  while (w > 48) {
    w = Math.max(48, Math.round(w / 2));
    h = Math.max(1, Math.round((h * w) / src.width));
    const next = document.createElement("canvas");
    next.width = w;
    next.height = h;
    next.getContext("2d")!.drawImage(src, 0, 0, w, h);
    src = next;
  }
  return src;
}

/** How far a zoomed-out room's top and bottom edges fade into the bands, as a share of its height. */
const SEAM = 0.07;
/** The backdrop's rows at each edge stretched over a band, as a share of its height. */
const EDGE_ROWS = 0.03;
/** How dark a band gets at the screen's edge (over the ground colour). */
const BAND_DIM = 0.6;

/**
 * The bands above and below a zoomed-out room: its blurred edge rows,
 * stretched out from the room, so the colours carry on across the seam, then
 * darkening toward the screen's edge.
 */
function drawBands(g: CanvasRenderingContext2D, bd: HTMLCanvasElement, r: Frame, H: number): void {
  const rows = Math.max(1, Math.round(bd.height * EDGE_ROWS));
  const bottom = r.y + r.h;
  const band = (sy: number, y0: number, y1: number, dark: number) => {
    if (y1 - y0 < 0.5) return;
    g.drawImage(bd, 0, sy, bd.width, rows, r.x, y0, r.w, y1 - y0);
    const fade = g.createLinearGradient(0, dark === y0 ? y1 : y0, 0, dark);
    fade.addColorStop(0, `rgba(${GROUND}, 0)`);
    fade.addColorStop(1, `rgba(${GROUND}, ${BAND_DIM})`);
    g.fillStyle = fade;
    g.fillRect(r.x, y0, r.w, y1 - y0);
  };
  // A pixel of overlap under the room, so no hairline shows at the seam.
  band(0, 0, r.y + 1, 0);
  band(bd.height - rows, bottom - 1, H, H);
}

/**
 * Fade the room's top and bottom edges into the bands: the blurred copy of
 * the room, lined up with it, drawn over each edge and fading out inward.
 * `scratch` is a reusable canvas (in CSS pixels) for the faded strip.
 */
function featherSeams(
  g: CanvasRenderingContext2D,
  scratch: HTMLCanvasElement,
  bd: HTMLCanvasElement,
  r: Frame,
  W: number,
  H: number,
): void {
  const depth = Math.max(8, Math.round(r.h * SEAM));
  const w = Math.ceil(W);
  if (scratch.width !== w || scratch.height !== depth) {
    scratch.width = w;
    scratch.height = depth;
  }
  const s = scratch.getContext("2d")!;
  const edge = (top: boolean) => {
    const y = top ? r.y : r.y + r.h - depth;
    if (top ? r.y <= 0.5 : r.y + r.h >= H - 0.5) return;
    s.globalCompositeOperation = "copy";
    s.drawImage(bd, r.x, r.y - y, r.w, r.h);
    s.globalCompositeOperation = "destination-in";
    const fade = s.createLinearGradient(0, 0, 0, depth);
    fade.addColorStop(top ? 0 : 1, "rgba(0,0,0,1)");
    fade.addColorStop(top ? 1 : 0, "rgba(0,0,0,0)");
    s.fillStyle = fade;
    s.fillRect(0, 0, w, depth);
    g.drawImage(scratch, 0, y, w, depth);
  };
  edge(true);
  edge(false);
}

function maskBox(c: HTMLCanvasElement): Box | null {
  const g = c.getContext("2d");
  if (!g || !c.width || !c.height) return null;
  const { data } = g.getImageData(0, 0, c.width, c.height);
  let x0 = c.width,
    y0 = c.height,
    x1 = -1,
    y1 = -1;
  const step = Math.max(1, Math.floor(Math.min(c.width, c.height) / 300));
  for (let y = 0; y < c.height; y += step) {
    for (let x = 0; x < c.width; x += step) {
      if (data[(y * c.width + x) * 4 + 3]! < 96) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (x1 < 0) return null;
  return { x: x0 / c.width, y: y0 / c.height, w: (x1 - x0 + step) / c.width, h: (y1 - y0 + step) / c.height };
}

const rgba = (c: Rgb, a: number) =>
  `rgba(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])},${Math.max(0, Math.min(1, a)).toFixed(3)})`;
const mixRgb = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** Ease `cur` toward `target` with a time constant of `tau` seconds. */
/** The room's ground: behind the Still, and the dim over the blurred bands beside it. */
const GROUND = "18, 14, 11";
/** How long to wait for a window mask before showing the room without it (a stalled load would otherwise keep it dark). */
const MASK_WAIT_MS = 1500;
/** How often the chrome is measured for the frame (it moves rarely; measuring forces layout). */
const CHROME_EVERY_MS = 300;

/** A number for each lamp mark the store hands over (a new mark is a new object), for the kept light's key. */
const lampIds = new WeakMap<object, number>();
let nextLampId = 0;
const lampId = (mark: object) => {
  let id = lampIds.get(mark);
  if (id === undefined) lampIds.set(mark, (id = nextLampId++));
  return id;
};

const ease = (cur: number, target: number, dt: number, tau = 0.8) => cur + (target - cur) * (1 - Math.exp(-dt / tau));

const smoothstep = (u: number) => u * u * (3 - 2 * u);

/**
 * One cone of light from (x, y), fading out to `reach`, in `rgb` at `alpha`
 * at its heart. The caller sets the composite operation on `g` ("lighter" to
 * add light, "destination-out" to clear the dark). A spread of π or more is
 * a full circle.
 *
 * The cone is two smooth gradients multiplied on the scratch layer `s`: a
 * conic one across its angle (full inside the spread, easing to nothing
 * across its edge, so the edge widens with distance as a penumbra does) and
 * a radial one along its length, by `falloff` in throw.ts.
 */
function drawCone(
  g: CanvasRenderingContext2D,
  s: CanvasRenderingContext2D,
  x: number,
  y: number,
  aim: number,
  spread: number,
  reach: number,
  rgb: Rgb,
  alpha: number,
) {
  if (!(alpha > 0.002) || !(reach > 1)) return;
  const x0 = x - reach,
    y0 = y - reach,
    d = reach * 2;
  s.save();
  s.globalCompositeOperation = "source-over";
  s.globalAlpha = 1;
  s.clearRect(x0 - 2, y0 - 2, d + 4, d + 4);
  if (spread >= Math.PI) s.fillStyle = rgba(rgb, 1);
  else {
    // Offset 0.5 is the aim; the edge eases out either side of it.
    const across = s.createConicGradient(aim - Math.PI, x, y);
    across.addColorStop(0, rgba(rgb, 0));
    across.addColorStop(1, rgba(rgb, 0));
    for (let i = 0; i <= EDGE_STOPS; i++) {
      const u = i / EDGE_STOPS;
      const off = Math.min(Math.PI, Math.max(0, spread - EDGE + 2 * EDGE * u)) / (2 * Math.PI);
      const c = rgba(rgb, 1 - smoothstep(u));
      across.addColorStop(0.5 - off, c);
      across.addColorStop(0.5 + off, c);
    }
    s.fillStyle = across;
  }
  s.fillRect(x0, y0, d, d);
  s.globalCompositeOperation = "destination-in";
  const along = s.createRadialGradient(x, y, 0, x, y, reach);
  const a = Math.min(1, alpha);
  for (let k = 0; k <= FALL_STOPS; k++) {
    const o = k / FALL_STOPS;
    along.addColorStop(o, `rgba(0,0,0,${(a * falloff(o, 1)).toFixed(4)})`);
  }
  s.fillStyle = along;
  s.fillRect(x0, y0, d, d);
  s.restore();
  // Onto `g`, only the cone's square (in device pixels; any clip on `g` still holds).
  const k = s.getTransform().a;
  const cw = s.canvas.width,
    ch = s.canvas.height;
  const px = Math.max(0, Math.floor(x0 * k)),
    py = Math.max(0, Math.floor(y0 * k));
  const pw = Math.min(cw, Math.ceil((x0 + d) * k)) - px,
    ph = Math.min(ch, Math.ceil((y0 + d) * k)) - py;
  if (pw <= 0 || ph <= 0) return;
  g.save();
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.drawImage(s.canvas, px, py, pw, ph, px, py, pw, ph);
  g.restore();
}

/**
 * A Throw: its main cone and, out of the shade's other end, its weaker up
 * cone. The cones start at the shade's edge: inside it, the shade's own glow
 * is drawn instead.
 */
function drawThrow(
  g: CanvasRenderingContext2D,
  s: CanvasRenderingContext2D,
  t: PlacedThrow,
  rgb: Rgb,
  alpha: number,
  shade: readonly [number, number][] | null,
) {
  if (shade) {
    g.save();
    g.beginPath();
    g.rect(-1e5, -1e5, 2e5, 2e5);
    shade.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.closePath();
    g.clip("evenodd");
  }
  drawCone(g, s, t.x, t.y, t.aim, t.spread, t.reach, rgb, alpha);
  if (t.up > 0) drawCone(g, s, t.x, t.y, t.aim + Math.PI, t.upSpread, t.reach * UP_REACH, rgb, alpha * t.up);
  if (shade) g.restore();
}

function fillPoly(g: CanvasRenderingContext2D, pts: readonly [number, number][]) {
  g.beginPath();
  pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
  g.closePath();
  g.fill();
}

/**
 * Steam as a few thin ribbons: each leaves the rim narrow, curls on waves that
 * travel up it, widens and drifts as it climbs, and breaks into wisps where
 * a slow travelling noise thins it out. `phase` is the cup's own clock.
 */
function drawWisps(ctx: CanvasRenderingContext2D, sx: number, sy: number, u: number, phase: number, col: Rgb, alpha: number, seed: number) {
  const H = u * 0.15; // how high it rises before it's gone
  const STEPS = 40;
  const t = phase;
  const xs: number[] = [];
  const as: number[] = [];
  for (let k = 0; k < 3; k++) {
    const p = seed * 1.31 + k * 2.17;
    const strength = k === 0 ? 1 : 0.65;
    xs.length = 0;
    as.length = 0;
    for (let j = 0; j <= STEPS; j++) {
      const h = j / STEPS; // 0 at the rim, 1 at the top
      // Waves that travel up the ribbon (−t), growing with height: the curl.
      const curl =
        Math.sin(h * 9 - t * 1.6 + p) * 0.55 + Math.sin(h * 17 - t * 2.7 + p * 1.7) * 0.25 + Math.sin(h * 4 - t * 0.6 + p * 0.5) * 0.6;
      const drift = Math.sin(t * 0.23 + p) * 0.5 * h * h; // the air in the room leaning it over
      xs.push(sx + (curl * (0.004 + h * 0.03) + drift * 0.03 + (k - 1) * 0.003) * u);
      // Where the ribbon thins and breaks: a slow noise that also rises.
      const gap = 0.5 + 0.5 * Math.sin(h * 11 - t * 1.9 + p * 2.3) * Math.sin(h * 5.3 - t * 0.8 + p);
      const env = Math.min(1, h / 0.08) * Math.pow(1 - h, 1.6);
      as.push(alpha * strength * env * (0.25 + 0.75 * gap * gap));
    }
    // Each ribbon is one filled shape (so nothing overlaps and doubles up),
    // faded along its height by a gradient: a soft halo, then a finer core.
    for (const [width, grow, gain] of [
      [0.006, 0.03, 0.16],
      [0.002, 0.007, 0.32],
    ] as const) {
      const grad = ctx.createLinearGradient(0, sy, 0, sy - H);
      for (let j = 0; j <= STEPS; j++) grad.addColorStop(j / STEPS, rgba(col, Math.max(0, as[j]! * gain)));
      ctx.beginPath();
      for (let j = 0; j <= STEPS; j++) {
        const half = ((width + (j / STEPS) * grow) * u) / 2;
        const y = sy - (j / STEPS) * H;
        if (j === 0) ctx.moveTo(xs[j]! - half, y);
        else ctx.lineTo(xs[j]! - half, y);
      }
      for (let j = STEPS; j >= 0; j--) {
        const half = ((width + (j / STEPS) * grow) * u) / 2;
        ctx.lineTo(xs[j]! + half, sy - (j / STEPS) * H);
      }
      ctx.closePath();
      ctx.fillStyle = grad;
      ctx.fill();
    }
  }
}

type RoomScene = ReturnType<typeof useRoomStore.getState>["scene"];

/**
 * The scene's pictures, loaded as the store's scene changes: the Still, the
 * view (two-layer rooms), the window mask and the glass panes' drop mask. A
 * load that finishes after the room has moved on is dropped.
 */
function createSceneAssets() {
  const loaded = () => {
    a.gen++;
    a.onLoad();
  };
  const a = {
    stillUrl: null as string | null,
    stillImg: null as HTMLImageElement | null,
    viewUrl: null as string | null,
    viewImg: null as HTMLImageElement | null,
    maskKey: null as string | null,
    maskCanvas: null as HTMLCanvasElement | null,
    maskFailed: false,
    maskBounds: null as Box | null,
    /** Where the glass is, so a narrow screen's frame can keep some window in view. */
    glass: null as GlassMap | null,
    /** When the current mask started loading. */
    maskSince: 0,
    /** A tiny copy of the room, stretched blurry behind it when it's zoomed out to fit a narrow screen. */
    backdrop: null as HTMLCanvasElement | null,
    dropKey: null as string | null,
    dropCanvas: null as HTMLCanvasElement | null,
    dropBounds: null as Box | null,
    /** The Sky cut to the glass, where stars and the Veil show; its bounds as fractions of the Still. */
    skyKey: null as string | null,
    skyCanvas: null as HTMLCanvasElement | null,
    skyBounds: null as Box | null,
    /** Bumped whenever an image or mask arrives or goes, so cached layers know to redraw. */
    gen: 0,
    /** Called when something loads after the fact (the renderer may be resting). */
    onLoad: () => {},
    /** Follow the scene. True when the Still changed, so the room fades in again. */
    sync(scene: RoomScene): boolean {
      let stillChanged = false;
      if (scene?.still !== a.stillUrl) {
        a.stillUrl = scene?.still ?? null;
        a.gen++;
        a.stillImg = null;
        a.backdrop = null;
        stillChanged = true;
        if (a.stillUrl) {
          const img = roomImage(a.stillUrl);
          img.onload = () => {
            a.stillImg = img;
            loaded();
          };
        }
      }
      if ((scene?.view ?? null) !== a.viewUrl) {
        a.viewUrl = scene?.view ?? null;
        a.gen++;
        a.viewImg = null;
        a.backdrop = null;
        if (a.viewUrl) {
          const img = roomImage(a.viewUrl);
          img.onload = () => {
            a.viewImg = img;
            loaded();
          };
        }
      }
      // An explicit mask wins; otherwise a two-layer room's transparency is the mask.
      const wantMask = scene?.mask ? `L:${scene.mask}` : scene?.view && scene.still ? `A:${scene.still}` : null;
      if (wantMask !== a.maskKey) {
        a.maskKey = wantMask;
        a.gen++;
        a.maskCanvas = null;
        a.maskBounds = null;
        a.maskFailed = false;
        a.glass = null;
        a.maskSince = performance.now();
        setGlass(null);
        if (wantMask) {
          const key = wantMask;
          loadMask(
            wantMask.slice(2),
            wantMask[0] === "L" ? "luminance" : "inverse-alpha",
            (c) => {
              if (a.maskKey !== key) return; // a newer room is loading
              a.maskCanvas = c;
              a.maskBounds = maskBox(c);
              a.glass = glassMapFrom(c);
              setGlass(a.glass); // lets the Board keep stickies off the glass
              loaded();
            },
            () => {
              if (a.maskKey === key) a.maskFailed = true; // darken the whole frame rather than nothing
              loaded();
            },
          );
        }
      }
      // Where rain beads: the glass panes, when the room has open-air ones too.
      const wantDrops = scene?.dropMask ?? null;
      if (wantDrops !== a.dropKey) {
        a.dropKey = wantDrops;
        a.gen++;
        a.dropCanvas = null;
        a.dropBounds = null;
        if (wantDrops) {
          const key = wantDrops;
          loadMask(wantDrops, "luminance", (c) => {
            if (a.dropKey !== key) return;
            a.dropCanvas = c;
            a.dropBounds = maskBox(c);
            loaded();
          });
        }
      }
      const wantSky = scene?.skyMask ?? null;
      if (wantSky !== a.skyKey) {
        a.skyKey = wantSky;
        a.gen++;
        a.skyCanvas = null;
        a.skyBounds = null;
        if (wantSky) {
          const key = wantSky;
          loadMask(wantSky, "luminance", (c) => {
            if (a.skyKey !== key) return;
            a.skyCanvas = c;
            a.skyBounds = maskBox(c);
            loaded();
          });
        }
      }
      return stillChanged;
    },
  };
  return a;
}

/**
 * Draw the room on `canvas`, following the store, until the returned stop
 * function is called.
 *
 * It draws only while something moves, and redraws only what changed. The
 * graded room (the Still, its bands, the hour's tint and daylight, the view's
 * grade) is kept on a layer of its own, redrawn only while one of those is
 * still easing; the room's dark and the lamps' light are kept too, redrawn
 * when a lamp's power changes enough to see; and the three are kept put
 * together, so a frame starts from one copy and adds only what moves (the
 * sky, steam, weather, beads, grain, the bulbs' glow). With nothing moving at
 * all (no weather, steam, grain, flicker or twinkle, everything eased in)
 * the loop rests until the store, an image, the screen or the chrome changes.
 */
function startRoomRenderer(canvas: HTMLCanvasElement, panSurface: HTMLElement): () => void {
  const ctx = canvas.getContext("2d")!;
  const weather = document.createElement("canvas");
  const wctx = weather.getContext("2d")!;
  // A scratch layer for anything kept to the glass (or to the room around it).
  const fx = document.createElement("canvas");
  const fctx = fx.getContext("2d")!;
  // The lamps' light (added up on black), and the room in that light.
  const light = document.createElement("canvas");
  const lctx = light.getContext("2d")!;
  const litRoom = document.createElement("canvas");
  const rctx = litRoom.getContext("2d")!;
  // Scratch for one cone at a time.
  const cone = document.createElement("canvas");
  const cctx = cone.getContext("2d")!;
  // Scratch for a zoomed-out room's faded edge.
  const seam = document.createElement("canvas");
  // The graded room, and the room's dark: kept between frames, redrawn only when they change.
  const base = document.createElement("canvas");
  const bctx = base.getContext("2d")!;
  const darkLayer = document.createElement("canvas");
  const dctx = darkLayer.getContext("2d")!;
  // The room as it stands (graded, darkened, lit): what each frame starts from.
  const roomLayer = document.createElement("canvas");
  const mctx = roomLayer.getContext("2d")!;
  const dpr = Math.min(1.5, window.devicePixelRatio || 1);
  let W = 0,
    H = 0;
  const contexts = [ctx, wctx, fctx, lctx, rctx, cctx, bctx, dctx, mctx];
  // What each kept layer was last drawn for ("" = draw it again).
  let baseKey = "",
    darkKey = "",
    lightKey = "",
    roomKey = "";
  const size = () => {
    W = canvas.clientWidth;
    H = canvas.clientHeight;
    canvas.width =
      weather.width =
      fx.width =
      light.width =
      litRoom.width =
      cone.width =
      base.width =
      darkLayer.width =
      roomLayer.width =
        Math.round(W * dpr);
    canvas.height =
      weather.height =
      fx.height =
      light.height =
      litRoom.height =
      cone.height =
      base.height =
      darkLayer.height =
      roomLayer.height =
        Math.round(H * dpr);
    for (const c of contexts) c.setTransform(dpr, 0, 0, dpr, 0, 0);
    baseKey = darkKey = lightKey = roomKey = ""; // resized canvases are blank
  };
  size();

  const drops: Drop[] = Array.from({ length: MAX_DROPS }, () => {
    const depth = Math.random();
    return { x: Math.random() * W, y: Math.random() * H, len: 10 + depth * 22, speed: 500 + depth * 700, depth };
  });
  const flakes: Flake[] = Array.from({ length: MAX_FLAKES }, () => ({
    x: Math.random() * W,
    y: Math.random() * H,
    r: 0.8 + Math.random() * 2.4,
    speed: 18 + Math.random() * 40,
    phase: Math.random() * 6.28,
  }));
  /** A bead lands somewhere new on the glass and sits a while. */
  const respawn = (b: Bead) => {
    b.x = 0.02 + Math.random() * 0.96;
    b.y = Math.random() * 0.92;
    b.stuck = Math.random() * 3;
    b.age = 0;
    b.life = 5 + Math.random() * 10;
    b.trail.length = 0;
    return b;
  };
  // About a third are big enough to slide and leave a trail; the rest just sit and dry.
  const beads: Bead[] = Array.from({ length: MAX_BEADS }, () => {
    const r = 1.6 + Math.random() * 2.6;
    const b = respawn({
      x: 0,
      y: 0,
      r,
      slides: r > 3.1,
      speed: 0.03 + Math.random() * 0.07,
      stuck: 0,
      wob: Math.random() * 6.28,
      age: 0,
      life: 0,
      trail: [],
    });
    b.age = Math.random() * b.life; // already on the glass, at all ages
    return b;
  });

  // Reduced motion: steam is a still haze, beads stay put, nothing pulses.
  const motionQuery = window.matchMedia?.(REDUCED_MOTION_QUERY);
  /** A touch screen (a phone or tablet): no film grain, and slower falling weather. */
  const onPhone = window.matchMedia?.("(pointer: coarse)").matches ?? false;
  let reduced = motionQuery?.matches ?? false;
  const onMotion = (e: MediaQueryListEvent) => {
    reduced = e.matches;
    wake();
  };
  motionQuery?.addEventListener?.("change", onMotion);

  const tile = document.createElement("canvas");
  tile.width = tile.height = 256;
  const tctx = tile.getContext("2d")!;
  const noise = tctx.createImageData(256, 256);
  for (let i = 0; i < noise.data.length; i += 4) {
    const v = Math.random() * 255;
    noise.data[i] = noise.data[i + 1] = noise.data[i + 2] = v;
    noise.data[i + 3] = 255;
  }
  tctx.putImageData(noise, 0, 0);
  const grainPattern = ctx.createPattern(tile, "repeat")!;

  // The Sky's stars (made once per room) and the Veil's texture, in each colour it's drawn in.
  let starsKey = "";
  let stars: ReturnType<typeof starField> = [];
  let veilTex: HTMLCanvasElement | null = null;
  const veilTints = new Map<string, HTMLCanvasElement>();
  const veilIn = (rgb: Rgb) => {
    const q = rgb.map((v) => Math.round(v / 6) * 6);
    const key = q.join(",");
    let c = veilTints.get(key);
    if (!c) {
      veilTex ??= veilTexture();
      c = document.createElement("canvas");
      c.width = veilTex.width;
      c.height = veilTex.height;
      const vg = c.getContext("2d")!;
      vg.drawImage(veilTex, 0, 0);
      vg.globalCompositeOperation = "source-in";
      vg.fillStyle = `rgb(${key})`;
      vg.fillRect(0, 0, c.width, c.height);
      if (veilTints.size > 120) veilTints.clear(); // a long dusk passes through many shades
      veilTints.set(key, c);
    }
    return c;
  };

  // Assets follow the store's scene.
  const assets = createSceneAssets();
  let sceneAlpha = 0;

  // Eased values.
  const cur = { hour: 12, tint: 0, rain: 0, snow: 0, cloud: 0, wind: 0.2, grain: 0, vignette: 0, wet: 0, maskIn: 0 };
  const lampLevels: Record<string, number> = {};
  // A bulb's halo and core gradients, by place and colour.
  const bulbGlows = new Map<string, { halo: CanvasGradient; core: CanvasGradient }>();
  // Where each lamp was last marked, so one fading out after its statement goes away stays put.
  const lampAt: Record<string, LampState> = {};
  const steamLevels: Record<string, number> = {};
  const steamAt: Record<string, { x: number; y: number }> = {};
  const steamPhase: Record<string, number> = {};

  /**
   * Draw on the scratch layer, keep it to the glass ("in") or to the room
   * around the glass ("out"), and composite it onto the room. Without a
   * window, "in" shows nothing and "out" covers everything.
   */
  /** Add the room in the lamps' light (litRoom) onto `g`. */
  const addLight = (g: CanvasRenderingContext2D, flick = 1) => {
    g.save();
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalCompositeOperation = "lighter";
    g.globalAlpha = sceneAlpha * flick;
    g.drawImage(litRoom, 0, 0);
    g.restore();
  };
  // Where onGlass composites: the screen, or the graded room's kept layer while it's redrawn.
  let out = ctx;
  const onGlass = (
    mask: HTMLCanvasElement | null,
    r: Box,
    keep: "in" | "out",
    op: GlobalCompositeOperation,
    alpha: number,
    draw: ((g: CanvasRenderingContext2D) => void) | null,
    layer: { c: HTMLCanvasElement; g: CanvasRenderingContext2D } = { c: fx, g: fctx },
  ) => {
    if (!mask && keep === "in") return;
    // No `draw`: the layer already holds this (kept from an earlier frame); just composite it.
    if (draw) {
      const g = layer.g;
      g.globalCompositeOperation = "source-over";
      g.globalAlpha = 1;
      g.clearRect(0, 0, W, H);
      draw(g);
      if (mask) {
        g.globalCompositeOperation = keep === "in" ? "destination-in" : "destination-out";
        g.globalAlpha = 1;
        g.drawImage(mask, r.x, r.y, r.w, r.h);
      }
    }
    out.save();
    out.setTransform(1, 0, 0, 1, 0, 0);
    out.globalCompositeOperation = op;
    out.globalAlpha = alpha * sceneAlpha;
    out.drawImage(layer.c, 0, 0);
    out.restore();
  };

  /** Rain beads on the glass: most sit and dry, the bigger ones slide and leave a short trail. */
  const drawBeads = (
    g: CanvasRenderingContext2D,
    box: Box,
    unit: number,
    dt: number,
    t: number,
    highlightAt: (x: number, y: number) => Rgb,
  ) => {
    const count = Math.round(MAX_BEADS * Math.min(1, cur.wet));
    const fade = Math.min(1, cur.wet * 2.5);
    const rim = 1 - 0.55 * darknessAt(cur.hour); // a dark rim on a dark sky reads as a hole

    g.lineCap = "round";
    for (let i = 0; i < count; i++) {
      const b = beads[i]!;
      if (!reduced) {
        b.age += dt;
        if (b.slides) {
          if (b.stuck > 0) b.stuck -= dt;
          else {
            b.y += b.speed * dt * (0.5 + cur.rain * 0.8);
            b.x += (Math.sin(t * 3.5 + b.wob) * 0.004 + cur.wind * 0.006) * dt;
            b.trail.push(b.x, b.y);
            if (b.trail.length > TRAIL * 2) b.trail.splice(0, 2);
            if (Math.random() < dt * 0.5) b.stuck = 0.4 + Math.random() * 2;
          }
          if (b.y > 1.02) respawn(b);
        } else if (b.age > b.life) respawn(b);
      }
      const life = b.slides ? 1 : Math.min(1, b.age / 0.6, Math.max(0, (b.life - b.age) / 1.5));
      const a = fade * life;
      if (a < 0.01) continue;
      const dx = box.x + b.x * box.w,
        dy = box.y + b.y * box.h,
        dr = b.r * Math.max(0.8, unit);
      const highlight = highlightAt(dx, dy);
      if (b.trail.length > 4 && !reduced) {
        g.strokeStyle = rgba(highlight, 0.2 * a);
        g.lineWidth = Math.max(0.8, dr * 0.6);
        g.beginPath();
        g.moveTo(box.x + b.trail[0]! * box.w, box.y + b.trail[1]! * box.h);
        for (let k = 2; k < b.trail.length; k += 2) g.lineTo(box.x + b.trail[k]! * box.w, box.y + b.trail[k + 1]! * box.h);
        g.stroke();
      }
      // A bead is a tiny lens: a darker rim (it reads on a bright sky), the
      // room's light gathered in a crescent at its base (it reads at night),
      // and a small highlight up top.
      g.fillStyle = rgba([16, 22, 34], 0.2 * a * rim);
      g.beginPath();
      g.ellipse(dx, dy, dr, dr * 1.12, 0, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = rgba(highlight, 0.3 * a);
      g.lineWidth = Math.max(0.7, dr * 0.32);
      g.beginPath();
      g.ellipse(dx, dy, dr * 0.78, dr * 0.88, 0, Math.PI * 0.15, Math.PI * 0.85);
      g.stroke();
      g.fillStyle = rgba(highlight, 0.45 * a);
      g.beginPath();
      g.arc(dx - dr * 0.3, dy - dr * 0.4, Math.max(0.5, dr * 0.26), 0, Math.PI * 2);
      g.fill();
    }
  };

  /** Rain and snow on their own layer, cut to the Window mask, composited onto the room; false when there's nothing falling or no glass for it to fall past. */
  const drawWeather = (r: { x: number; y: number; w: number; h: number }, dt: number): boolean => {
    // Nothing falling (or no glass for it to fall past): no layer to clear, no drops to move.
    const fall = Math.min(1, (W * H) / (1440 * 900));
    if (!assets.maskCanvas || (cur.rain <= 0.01 && MAX_DROPS * cur.rain * fall < 1 && MAX_FLAKES * cur.snow * fall < 1)) return false;
    const w = wctx;
    w.globalCompositeOperation = "source-over";
    w.clearRect(0, 0, W, H);
    // As many drops per square pixel on a phone as on a desktop, not as many drops.
    const density = Math.min(1, (W * H) / (1440 * 900));
    const activeDrops = assets.maskCanvas ? Math.floor(MAX_DROPS * cur.rain * density) : 0;
    const slant = cur.wind * 0.35;
    // Reduced motion: the rain and snow hold still, a texture on the glass rather than a fall.
    const step = reduced ? 0 : dt;
    // Rain lowers contrast outside: a soft grey veil that grows with intensity.
    // At night the veil is a dark blue-grey, so it doesn't wash out the dark.
    if (assets.maskCanvas && cur.rain > 0.01) {
      w.globalAlpha = Math.min(0.32, cur.rain * 0.35);
      w.fillStyle = rgba(mixRgb([150, 158, 168], [46, 54, 72], darknessAt(cur.hour) * cur.tint), 1);
      w.fillRect(0, 0, W, H);
    }
    w.lineCap = "round";
    for (let i = 0; i < MAX_DROPS; i++) {
      const d = drops[i]!;
      d.y += d.speed * step;
      d.x += d.speed * slant * step;
      if (d.y > H) {
        d.y = -d.len - Math.random() * 100;
        d.x = Math.random() * (W + 200) - 100;
      }
      if (i >= activeDrops) continue;
      // Two-tone streak: a darker body (reads on bright skies), a light core (reads at night).
      w.beginPath();
      w.moveTo(d.x, d.y);
      w.lineTo(d.x - d.len * slant, d.y - d.len);
      w.globalAlpha = 0.1 + d.depth * 0.22;
      w.lineWidth = 1.4 + d.depth * 1.2;
      w.strokeStyle = "rgb(88,98,112)";
      w.stroke();
      w.globalAlpha = 0.15 + d.depth * 0.35;
      w.lineWidth = 0.6 + d.depth * 0.7;
      w.strokeStyle = "rgb(225,235,255)";
      w.stroke();
    }
    const activeFlakes = assets.maskCanvas ? Math.floor(MAX_FLAKES * cur.snow * density) : 0;
    w.fillStyle = "#fff";
    for (let i = 0; i < MAX_FLAKES; i++) {
      const f = flakes[i]!;
      f.phase += step;
      f.y += f.speed * step;
      f.x += (Math.sin(f.phase) * 14 + cur.wind * 40) * step;
      if (f.y > H + 5) {
        f.y = -5;
        f.x = Math.random() * W;
      }
      if (i >= activeFlakes) continue;
      w.globalAlpha = 0.45 + (f.r / 3.2) * 0.5;
      w.beginPath();
      w.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      w.fill();
    }
    if (assets.maskCanvas && (activeDrops > 0 || activeFlakes > 0 || cur.rain > 0.01)) {
      w.globalCompositeOperation = "destination-in";
      w.globalAlpha = 1;
      w.drawImage(assets.maskCanvas, r.x, r.y, r.w, r.h);
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalCompositeOperation = "source-over";
      ctx.globalAlpha = sceneAlpha;
      ctx.drawImage(weather, 0, 0);
      ctx.restore();
    }
    return true;
  };

  // What the frame keeps in view, worked out again when the room or its glass changes.
  let keep: Span[] = [];
  let framedScene: RoomScene | undefined;
  let framedGlass: GlassMap | null = null;
  // The chrome's clear band, measured now and then; the frame it gives, and the frame drawn (eased toward it).
  let clear: Band | undefined;
  let clearAt = -Infinity;
  let targetKey = "";
  let target: Frame | null = null;
  let shown: Frame | null = null;
  let shownSize = "";
  /**
   * The hand's pan: on a screen narrower than the room (a phone held upright),
   * a sideways drag on the room slides it along. Where it's left is the
   * `Look` (the point across the Still in the screen's middle), kept beside
   * the hand settings and sent in the room's links; mid-drag it's here.
   */
  let dragLook: number | null = null;
  let dragging = false;
  // The scene and frame the room's spots were last worked out for.
  let spotsFor: RoomScene | null | undefined = null;
  let spotsAt = "";

  let last = performance.now();
  let raf = 0;
  let vignette: CanvasGradient | null = null;
  let vignetteSize = "";
  /**
   * With nothing falling past the glass the room changes slowly (light easing,
   * steam, a lamp's flicker), so it draws at about 30 fps instead of every
   * display frame: the same picture for roughly half the GPU and battery.
   * Falling weather draws at up to 60 fps, or 30 on a phone (touch), whatever
   * the display's own rate (a 120 Hz phone would otherwise draw 120).
   */
  let lastDraw = 0;
  const CALM_FRAME_MS = 32;
  const FALL_FRAME_MS = onPhone ? CALM_FRAME_MS : 15;
  /** Whether anything moved in the last frame drawn (see drawFrame). */
  let moving = false;
  /** Still easing toward `to`: worth another frame. */
  const settling = (v: number, to: number, tol = 1e-3) => {
    if (Math.abs(v - to) > tol) moving = true;
  };
  /**
   * One bad value (a lamp half-written mid-stream, an image still decoding)
   * must never stop the room: a frame that throws is skipped, reported once,
   * and drawing carries on. (Rethrowing every frame also floods the dev
   * error overlay, which freezes the tab.)
   */
  let reported = false;
  /**
   * While drawing is held (see drawing.ts) the loop stops, keeping its last
   * frame; `oneMore` lets frames through until one shows the whole picture
   * (the Still loaded and faded fully in), at the start and after a resize.
   */
  let oneMore = true;
  /** The loop is going (a frame or a timer toward one is pending); false while it rests. */
  let running = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Ask for a frame `gap` ms from now: a far one waits on a timer, not on every display refresh. */
  const next = (gap: number) => {
    if (gap > 12)
      timer = setTimeout(() => {
        timer = undefined;
        raf = requestAnimationFrame(frame);
      }, gap - 8);
    else raf = requestAnimationFrame(frame);
  };
  const wake = () => {
    if (running || (drawingHeld() && !oneMore)) return;
    running = true;
    last = performance.now();
    raf = requestAnimationFrame(frame);
  };
  const frame = (now: number) => {
    raf = 0;
    if (drawingHeld() && !oneMore) {
      running = false;
      return;
    }
    const calm = reduced || (cur.rain < 0.01 && cur.snow < 0.01);
    const gap = calm ? CALM_FRAME_MS : FALL_FRAME_MS;
    if (now - lastDraw < gap) {
      next(gap - (now - lastDraw));
      return;
    }
    lastDraw = now;
    let more = true;
    try {
      more = drawFrame(now);
      // Held before the Still arrived (or mid fade-in): keep drawing until it shows in full.
      if (sceneAlpha > 0.99) oneMore = false;
    } catch (e) {
      if (!reported) {
        reported = true;
        console.warn("[room] a frame failed to draw and was skipped:", e, {
          scene: useRoomStore.getState().scene?.still,
          lamps: useRoomStore.getState().lamps,
        });
      }
      // Clear any half-set state (a clip, a composite mode), then put the pixel ratio back.
      baseKey = darkKey = lightKey = roomKey = "";
      for (const c of contexts) {
        (c as CanvasRenderingContext2D & { reset?: () => void }).reset?.();
        c.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
    }
    // Nothing moving: rest on this frame until something changes (see the wakes below).
    if (more || oneMore) next(gap);
    else running = false;
  };
  /** Draw one frame; true while anything still moves (and so wants another). */
  const drawFrame = (now: number): boolean => {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    const s = useRoomStore.getState();
    moving = false;

    if (assets.sync(s.scene)) {
      sceneAlpha = 0;
      shown = null; // a new room is framed at once, not glided to
    }

    cur.hour = s.scene ? ease(cur.hour, s.hour, dt, 1.2) : s.hour;
    cur.tint = ease(cur.tint, s.scene ? 1 : 0, dt);
    cur.rain = ease(cur.rain, s.rain, dt);
    cur.snow = ease(cur.snow, s.snow, dt);
    // Rain and snow bring their own cloud (the bridge applies this too; applying it twice is harmless).
    const cloud = cloudCover(s);
    cur.cloud = ease(cur.cloud, cloud, dt, 3);
    cur.wind = ease(cur.wind, s.wind, dt);
    cur.grain = ease(cur.grain, s.grain, dt);
    cur.vignette = ease(cur.vignette, s.scene ? s.vignette : 0, dt);
    // The glass gets wet quickly and dries slowly after the rain stops.
    const wet = Math.min(1, s.rain * 1.4);
    cur.wet = ease(cur.wet, wet, dt, wet > cur.wet ? 2 : 8);
    settling(cur.hour, s.hour);
    settling(cur.tint, s.scene ? 1 : 0);
    settling(cur.rain, s.rain);
    settling(cur.snow, s.snow);
    settling(cur.cloud, cloud);
    settling(cur.wind, s.wind);
    settling(cur.grain, s.grain);
    settling(cur.vignette, s.scene ? s.vignette : 0);
    settling(cur.wet, wet);

    const twoLayer = !!assets.viewUrl;
    // Wait for the mask too (a while): it says where the window is, and so where a narrow screen's frame sits.
    const maskSettled = !assets.maskKey || !!assets.maskCanvas || assets.maskFailed || now - assets.maskSince > MASK_WAIT_MS;
    if (!assets.stillImg || (twoLayer && !assets.viewImg) || !maskSettled) {
      ctx.globalCompositeOperation = "source-over";
      ctx.globalAlpha = 1;
      ctx.fillStyle = `rgb(${GROUND})`;
      ctx.fillRect(0, 0, W, H);
      setStillRect(null);
      setRoomSpots([]);
      spotsFor = null;
      shown = null;
      return true; // keep looking until it's all here
    }
    sceneAlpha = ease(sceneAlpha, 1, dt, 0.6);
    settling(sceneAlpha, 1);
    const iw = assets.stillImg.naturalWidth,
      ih = assets.stillImg.naturalHeight;
    if (s.scene !== framedScene || assets.glass !== framedGlass) {
      framedScene = s.scene;
      framedGlass = assets.glass;
      const spots = (marks: Record<string, { x: number; y: number }> | undefined) =>
        Object.values(marks ?? {}).map(({ x, y }) => ({ x, y }));
      keep = keepSpans(spots(s.scene?.props), spots(s.scene?.marks), assets.glass ? glassColumns(assets.glass) : undefined);
      targetKey = "";
    }
    if (now - clearAt > CHROME_EVERY_MS) {
      clearAt = now;
      clear = chromeBand(H);
    }
    const key = `${W}x${H} ${iw}x${ih} ${clear?.top} ${clear?.bottom}`;
    if (key !== targetKey) {
      targetKey = key;
      target = frameStill(W, H, iw, ih, keep, assets.glass?.focusX, clear);
    }
    // Glide to a new frame when the chrome moves or the mask arrives; jump on a new room or a new screen size.
    const size = `${W}x${H}`;
    const want = panned(target!, dragLook ?? s.look);
    if (!shown || size !== shownSize) shown = { ...want };
    else
      for (const k of ["x", "y", "w", "h"] as const) {
        // Under a finger, the room moves with it.
        shown[k] = dragging && k === "x" ? want.x : ease(shown[k], want[k], dt, 0.25);
        settling(shown[k], want[k], 0.05);
      }
    shownSize = size;
    const r = shown;
    setStillRect(r);
    const spotsKey = `${r.x} ${r.y} ${r.w} ${r.h}`;
    if (spotsFor !== s.scene || spotsKey !== spotsAt) {
      spotsFor = s.scene;
      spotsAt = spotsKey;
      setRoomSpots([
        ...Object.values(s.scene?.props ?? {}).map((p) => ({ x: r.x + p.x * r.w, y: r.y + p.y * r.h, w: 0.08 * r.w, h: 0.1 * r.h })),
        ...Object.values(s.scene?.marks ?? {}).map((l) => ({ x: r.x + l.x * r.w, y: r.y + l.y * r.h, w: 0.14 * r.w, h: 0.24 * r.h })),
      ]);
    }
    const t = now / 1000;
    const day = daylightAt(cur.hour) * cur.tint;
    const banded = r.h < H - 1;
    // The graded room, redrawn only when it would look different.
    const bk = `${assets.gen} ${W}x${H} ${r.x.toFixed(1)} ${r.y.toFixed(1)} ${r.w.toFixed(1)} ${r.h.toFixed(1)} ${cur.hour.toFixed(3)} ${cur.tint.toFixed(3)} ${sceneAlpha.toFixed(3)}`;
    if (bk !== baseKey) {
      baseKey = bk;
      const g = bctx;
      out = bctx;
      try {
        g.globalCompositeOperation = "source-over";
        g.globalAlpha = 1;
        g.fillStyle = `rgb(${GROUND})`;
        g.fillRect(0, 0, W, H);
        g.globalAlpha = sceneAlpha;
        // Zoomed out to fit a narrow screen: the room's own top and bottom edges,
        // blurred, carry on into the bands and darken toward the screen's edge.
        if (banded) {
          assets.backdrop ??= blurredBackdrop(assets.stillImg, twoLayer ? assets.viewImg : null);
          drawBands(g, assets.backdrop, r, H);
        }
        // Two layers: the view, then the room PNG over it. Everything kept to
        // the glass below is cut by the room's transparency, so it lands
        // between the two, as if drawn there.
        if (twoLayer) g.drawImage(assets.viewImg!, r.x, r.y, r.w, r.h);
        g.drawImage(assets.stillImg, r.x, r.y, r.w, r.h);
        // ...and the room's edges fade into them, so there's no hard line.
        if (banded) featherSeams(g, seam, assets.backdrop!, r, W, H);

        // tint
        const tint = tintAt(cur.hour);
        g.globalCompositeOperation = "multiply";
        g.globalAlpha = tint.a * cur.tint;
        g.fillStyle = `rgb(${tint.rgb.map(Math.round).join(",")})`;
        g.fillRect(0, 0, W, H);

        // daylight: brighten (screen) and add a little warm contrast (soft-light)
        if (day > 0.01) {
          g.globalCompositeOperation = "screen";
          g.globalAlpha = 0.24 * day;
          g.fillStyle = "rgb(255,247,232)";
          g.fillRect(0, 0, W, H);
          g.globalCompositeOperation = "soft-light";
          g.globalAlpha = 0.35 * day;
          g.fillStyle = "rgb(255,236,210)";
          g.fillRect(0, 0, W, H);
        }

        // The view through the glass, graded on its own: a multiply, then the sky.
        const vg = viewGradeAt(cur.hour);
        if (assets.maskCanvas && vg.multA * cur.tint > 0.005) {
          onGlass(assets.maskCanvas, r, "in", "multiply", vg.multA * cur.tint, (g) => {
            g.fillStyle = rgba(vg.mult, 1);
            g.fillRect(0, 0, W, H);
          });
        }
        if (assets.maskCanvas && (vg.topA + vg.bottomA) * cur.tint > 0.005) {
          onGlass(assets.maskCanvas, r, "in", "source-over", cur.tint, (g) => {
            const sky = g.createLinearGradient(0, r.y, 0, r.y + r.h * 0.7);
            sky.addColorStop(0, rgba(vg.top, vg.topA));
            sky.addColorStop(0.45, rgba(vg.bottom, vg.bottomA));
            sky.addColorStop(1, rgba(vg.bottom, vg.bottomA * 0.35));
            g.fillStyle = sky;
            g.fillRect(0, 0, W, H);
          });
        }
      } finally {
        out = ctx;
      }
    }
    // lamps: eased levels and flicker, used by the dark, the light, the steam and the beads
    const lit: Lit[] = [];
    const names = new Set([...Object.keys(s.lamps), ...Object.keys(lampLevels)]);
    let li = 0;
    // What the lamps look like, to the nearest visible step and without their flicker: the kept dark and light are redrawn when it changes.
    let litKey = `${r.x.toFixed(1)} ${r.y.toFixed(1)} ${r.w.toFixed(1)} ${r.h.toFixed(1)} ${assets.gen}`;
    for (const name of names) {
      const lamp = s.lamps[name];
      if (lamp && Number.isFinite(lamp.x) && Number.isFinite(lamp.y) && Array.isArray(lamp.throws)) lampAt[name] = lamp;
      lampLevels[name] = ease(lampLevels[name] ?? 0, lamp?.level ?? 0, dt);
      settling(lampLevels[name]!, lamp?.level ?? 0);
      const lvl = lampLevels[name]!;
      const at = lampAt[name];
      if (lvl < 0.005 || !at) {
        if (!lamp && lvl < 0.005) {
          delete lampLevels[name];
          delete lampAt[name];
        }
        continue;
      }
      const bulb = bulbOf(at.bulb) ?? "warm";
      const phase = li++ * 1.7;
      const flick = reduced
        ? 1
        : bulb === "flame"
          ? 0.85 + Math.sin(now / 130 + phase) * 0.08 + Math.sin(now / 47 + phase) * 0.06
          : 0.97 + Math.sin(now / 900 + phase) * 0.02 + Math.sin(now / 237 + phase) * 0.01;
      const throws = at.throws
        .map((t) => placeThrow(t, r))
        .filter((t) => [t.x, t.y, t.aim, t.spread, t.reach, t.up, t.upSpread].every(Number.isFinite) && t.reach > 0);
      if (!throws.length || !Number.isFinite(lvl * flick)) continue; // nothing sane to draw yet
      if (!reduced) moving = true; // it flickers
      litKey += ` ${name}#${lampId(at)}:${lvl.toFixed(2)}`;
      const rgb = BULB_RGB[bulb];
      lit.push({
        rgb,
        power: lvl * flick,
        level: lvl,
        throws,
        shade: at.shade?.length ? at.shade.map(([x, y]) => [r.x + x * r.w, r.y + y * r.h] as [number, number]) : null,
        shadeRgb: at.tint ? mixRgb(at.tint, rgb, 0.25) : rgb,
        translucency: Number.isFinite(at.translucency) ? at.translucency : 0.7,
      });
    }
    const darkness = darknessAt(cur.hour);
    // How strongly the Throws show at this hour (faint by day, full at night), and the shades.
    const strength = throwStrength(darkness) * cur.tint;
    const shadeGlow = shadeStrength(darkness) * cur.tint;

    // The room's own dark, everywhere but the glass, cleared where each lit lamp's Throw falls.
    // While a window mask is still loading the dark would cover the glass
    // too, so it eases out slowly (a quick load barely dips; no bright pop
    // on a room change) and back in once the mask is there. A mask that
    // failed to load darkens the whole frame.
    const maskReady = assets.maskCanvas || !assets.maskKey || assets.maskFailed;
    cur.maskIn = ease(cur.maskIn, maskReady ? 1 : 0, dt, maskReady ? 0.3 : 1.5);
    settling(cur.maskIn, maskReady ? 1 : 0);
    const dark = roomDarkAt(cur.hour) * cur.tint * cur.maskIn;
    // The Sky through the glass (stars on a clear night, the cloud Veil in rain, snow or overcast), drawn below.
    const skyAt = assets.skyCanvas && assets.skyBounds && cur.tint > 0.01 ? assets.skyBounds : null;
    const skyNow = skyAt ? skyLook(cur.cloud, Math.max(cur.rain, cur.snow), darknessAt(cur.hour) * cur.tint, s.scene?.paintedSky) : null;
    const skyOn = !!skyNow && (skyNow.stars > 0.01 || skyNow.veil > 0.01);
    const darkOn = dark > 0.005;
    const lightOn = lit.length > 0 && strength > 0.005;
    if (!darkOn) darkKey = "";
    if (!lightOn) lightKey = "";
    const dk = darkOn ? `${litKey} ${dark.toFixed(3)} ${!!assets.maskCanvas}` : "";
    const lk = lightOn ? `${litKey} ${strength.toFixed(3)} ${shadeGlow.toFixed(3)} ${twoLayer}` : "";

    // The lamps' light: every Throw and every lit shade, in its colour, added
    // up on black; then the Still multiplied by it (the light takes the
    // colours of what it lands on), kept to the room (not its glass, not the
    // bands beside it), and added onto the room. Kept, and lit again only
    // when the lamps change enough to see.
    if (lightOn && lk !== lightKey) {
      lightKey = lk;
      lctx.save();
      lctx.setTransform(1, 0, 0, 1, 0, 0);
      lctx.globalCompositeOperation = "source-over";
      lctx.globalAlpha = 1;
      lctx.fillStyle = "#000";
      lctx.fillRect(0, 0, light.width, light.height);
      lctx.restore();
      lctx.globalCompositeOperation = "lighter";
      for (const l of lit) for (const t of l.throws) drawThrow(lctx, cctx, t, l.rgb, LIGHT_GAIN * l.level * strength, l.shade);
      // The Throws light the room, not the view through its glass. A shade
      // stands in front of the glass, so it glows even where a pane is
      // marked behind it.
      if (!twoLayer && assets.maskCanvas) {
        lctx.globalCompositeOperation = "destination-out";
        lctx.drawImage(assets.maskCanvas, r.x, r.y, r.w, r.h);
        lctx.globalCompositeOperation = "destination-over";
        lctx.save();
        lctx.setTransform(1, 0, 0, 1, 0, 0);
        lctx.fillStyle = "#000";
        lctx.fillRect(0, 0, light.width, light.height);
        lctx.restore();
      }
      lctx.globalCompositeOperation = "lighter";
      // Each shade glows brightest round its bulb and a little less at its rim.
      for (const l of lit) {
        if (!l.shade) continue;
        const { x: bx, y: by } = l.throws[0]!;
        const rim = Math.max(1, ...l.shade.map(([x, y]) => Math.hypot(x - bx, y - by)));
        const a = Math.min(1, l.level) * l.translucency * shadeGlow;
        const glow = lctx.createRadialGradient(bx, by, 0, bx, by, rim);
        glow.addColorStop(0, rgba(l.shadeRgb, Math.min(1, a * 1.5)));
        glow.addColorStop(1, rgba(l.shadeRgb, a * 0.7));
        lctx.fillStyle = glow;
        fillPoly(lctx, l.shade);
      }
      lctx.globalCompositeOperation = "source-over";

      rctx.globalAlpha = 1;
      rctx.globalCompositeOperation = "source-over";
      rctx.clearRect(0, 0, W, H);
      rctx.drawImage(assets.stillImg, r.x, r.y, r.w, r.h);
      rctx.save();
      rctx.setTransform(1, 0, 0, 1, 0, 0);
      rctx.globalCompositeOperation = "multiply";
      rctx.drawImage(light, 0, 0);
      rctx.restore();
      rctx.globalCompositeOperation = "destination-in";
      rctx.drawImage(assets.stillImg, r.x, r.y, r.w, r.h);
      rctx.globalCompositeOperation = "source-over";
    }

    // The room as it stands: the graded room, its dark (everywhere but the
    // glass, cleared where each lit lamp's Throw falls) and, with nothing in
    // the sky, the lamps' light. Kept, and put together again only when one
    // of them changes. (Under a sky the light goes on after the sky, as the
    // shades stand in front of the glass; a flickering light goes on each
    // frame, at that frame's brightness.)
    // The light's flicker, as one brightness over the kept light (weighted by how much each lamp gives).
    const total = lit.reduce((n, l) => n + l.level, 0);
    const flicker = total > 0 ? lit.reduce((n, l) => n + l.power, 0) / total : 1;
    const flickering = Math.abs(flicker - 1) > 0.001;
    const lightKept = lightOn && !skyOn && !flickering;
    const rk = `${baseKey}|${dk}|${lightKept ? lk : "-"}`;
    if (rk !== roomKey) {
      roomKey = rk;
      mctx.save();
      mctx.setTransform(1, 0, 0, 1, 0, 0);
      mctx.globalCompositeOperation = "copy";
      mctx.globalAlpha = 1;
      mctx.drawImage(base, 0, 0);
      mctx.restore();
      out = mctx;
      try {
        if (darkOn) {
          const fresh = dk !== darkKey;
          darkKey = dk;
          onGlass(
            assets.maskCanvas,
            r,
            "out",
            "source-over",
            1,
            !fresh
              ? null
              : (g) => {
                  g.fillStyle = rgba([14, 18, 34], dark);
                  g.fillRect(0, 0, W, H);
                  g.globalCompositeOperation = "destination-out";
                  for (const l of lit) {
                    const p = Math.min(1, l.level);
                    for (const t of l.throws) drawThrow(g, cctx, t, [0, 0, 0], CARVE * p, l.shade);
                    if (l.shade) {
                      g.fillStyle = rgba([0, 0, 0], 0.9 * p * l.translucency);
                      fillPoly(g, l.shade);
                    }
                  }
                },
            { c: darkLayer, g: dctx },
          );
        }
        if (lightKept) addLight(mctx);
      } finally {
        out = ctx;
      }
    }
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
    ctx.drawImage(roomLayer, 0, 0);
    ctx.restore();

    if (skyOn) {
      const sky = skyAt!;
      const look = skyNow!;
      const falling = Math.max(cur.rain, cur.snow);
      const skyDark = darknessAt(cur.hour) * cur.tint;
      if (!reduced) moving = true; // stars twinkle, the Veil drifts
      // Drawn after the room's dark: with no window mask (loading or failed) that dark covers the glass too, so it dims the sky as it would.
      const under = darkOn && !assets.maskCanvas ? 1 - dark : 1;
      if (look.stars > 0.01) {
        const key = `${assets.skyKey} ${s.scene?.stars ?? DEFAULT_STARS}`;
        if (key !== starsKey) {
          starsKey = key;
          stars = starField(sky, s.scene?.stars ?? DEFAULT_STARS, assets.skyKey ?? "");
        }
        onGlass(assets.skyCanvas, r, "in", "source-over", under, (g) => drawStars(g, stars, r, sky, look.stars, t, reduced));
      }
      if (look.veil > 0.01) {
        onGlass(assets.skyCanvas, r, "in", "source-over", under, (g) =>
          drawVeil(g, r, sky, { veil: look.veil, falling, dark: skyDark, wind: cur.wind, t: reduced ? 0 : t, tinted: veilIn }),
        );
      }
    }

    if (lightOn) {
      if (!lightKept) addLight(ctx, flicker);
      // The bulb itself: far brighter than anything it lights, so its
      // details burn out to a white-hot core in a halo of its own colour.
      // Bright by day too, though the halo shows less against daylight.
      const long = Math.max(r.w, r.h);
      const haloR = long * 0.05,
        coreR = long * 0.012;
      const hot: Rgb = [255, 250, 238];
      for (const l of lit) {
        const p = Math.min(1, l.power);
        for (const t of l.throws) {
          ctx.globalCompositeOperation = "screen";
          // The halo and core only change with the bulb's place and colour; their brightness is the alpha.
          const gk = `${t.x.toFixed(1)} ${t.y.toFixed(1)} ${haloR.toFixed(1)} ${l.rgb}`;
          let bulb = bulbGlows.get(gk);
          if (!bulb) {
            const halo = ctx.createRadialGradient(t.x, t.y, 0, t.x, t.y, haloR);
            for (let k = 0; k <= 12; k++) {
              const o = k / 12;
              halo.addColorStop(o, rgba(mixRgb(l.rgb, hot, 0.4 * (1 - o)), 0.75 * Math.pow(1 - o, 2.2)));
            }
            const core = ctx.createRadialGradient(t.x, t.y, 0, t.x, t.y, coreR);
            core.addColorStop(0, rgba(hot, 1));
            core.addColorStop(0.45, rgba(mixRgb(hot, l.rgb, 0.3), 0.85));
            core.addColorStop(1, rgba(l.rgb, 0));
            if (bulbGlows.size > 64) bulbGlows.clear(); // a frame gliding to a new place passes through many
            bulb = { halo, core };
            bulbGlows.set(gk, bulb);
          }
          const { halo, core } = bulb;
          ctx.globalAlpha = p * (0.45 + 0.55 * darkness) * sceneAlpha;
          ctx.fillStyle = halo;
          ctx.fillRect(t.x - haloR, t.y - haloR, haloR * 2, haloR * 2);
          ctx.globalCompositeOperation = "lighter";
          ctx.globalAlpha = p * sceneAlpha;
          ctx.fillStyle = core;
          ctx.fillRect(t.x - coreR, t.y - coreR, coreR * 2, coreR * 2);
        }
      }
      ctx.globalCompositeOperation = "source-over";
      ctx.globalAlpha = 1;
    }
    // What the Throws lend steam and beads where they reach them, as strong as they show at this hour.
    const shining = lit.map((l) => ({ rgb: l.rgb, power: l.power * strength, throws: l.throws }));

    // steam from marked cups
    const cups = new Set([...Object.keys(s.steam), ...Object.keys(steamLevels)]);
    for (const name of cups) {
      const want = s.steam[name];
      if (want && Number.isFinite(want.x) && Number.isFinite(want.y)) steamAt[name] = { x: want.x, y: want.y };
      steamLevels[name] = ease(steamLevels[name] ?? 0, want && Number.isFinite(want.level) ? want.level : 0, dt, 1.5);
      settling(steamLevels[name]!, want && Number.isFinite(want.level) ? want.level : 0);
      const at = steamAt[name];
      const look = steamLook(steamLevels[name]!, day);
      if (!at || look.alpha < 0.005) {
        if (!want && steamLevels[name]! < 0.005) {
          delete steamLevels[name];
          delete steamAt[name];
          delete steamPhase[name];
        }
        continue;
      }
      const u = r.h;
      const sx = r.x + at.x * r.w,
        sy = r.y + at.y * r.h;
      const glow = lightAt(sx, sy - u * 0.04, shining);
      const col = mixRgb([238, 236, 230], glow.rgb, 0.6 * glow.amount);
      ctx.globalCompositeOperation = "screen";
      ctx.globalAlpha = sceneAlpha;
      if (reduced) {
        // A still, faint haze above the cup.
        ctx.save();
        ctx.translate(sx, sy - u * 0.045);
        ctx.scale(1, 2.2);
        const hz = ctx.createRadialGradient(0, 0, 0, 0, 0, u * 0.026);
        hz.addColorStop(0, rgba(col, 0.2 * look.alpha));
        hz.addColorStop(1, rgba(col, 0));
        ctx.fillStyle = hz;
        ctx.beginPath();
        ctx.arc(0, 0, u * 0.026, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
        continue;
      }
      moving = true; // it rises
      steamPhase[name] = (steamPhase[name] ?? name.length * 0.37) + dt * look.speed;
      drawWisps(ctx, sx, sy, u, steamPhase[name]!, col, look.alpha, name.length);
    }

    // Falling weather and beads on the glass move (with reduced motion they hold still); with no glass to show them, nothing does.
    if (drawWeather(r, dt) && !reduced) moving = true;

    // Beads on the glass panes (open-air panes have none).
    const beadMask = s.scene?.dropMask ? assets.dropCanvas : assets.maskCanvas;
    const beadBox = s.scene?.dropMask ? assets.dropBounds : assets.maskBounds;
    if (beadMask && beadBox && cur.wet > 0.01) {
      const box = { x: r.x + beadBox.x * r.w, y: r.y + beadBox.y * r.h, w: beadBox.w * r.w, h: beadBox.h * r.h };
      const highlightAt = (x: number, y: number): Rgb => {
        const glow = lightAt(x, y, shining);
        return glow.amount > 0.005 ? mixRgb([226, 236, 250], glow.rgb, 0.6 * glow.amount) : [226, 236, 250];
      };
      // Bead size scales with the room: about 1–3.5 px on a 900 px tall image.
      onGlass(beadMask, r, "in", "source-over", 1, (g) => drawBeads(g, box, r.h / 900, dt, t, highlightAt));
      if (!reduced) moving = true;
    }

    // grain (not on a phone: its shimmer alone would keep the room drawing)
    if (cur.grain > 0.01 && !onPhone) {
      if (!reduced) moving = true; // it shimmers
      ctx.globalCompositeOperation = "overlay";
      ctx.globalAlpha = cur.grain * 0.35;
      ctx.save();
      // The grain shimmers by moving each frame; with reduced motion it stays put.
      if (!reduced) ctx.translate(-Math.random() * 256, -Math.random() * 256);
      ctx.fillStyle = grainPattern;
      ctx.fillRect(0, 0, W + 256, H + 256);
      ctx.restore();
    }

    // vignette
    ctx.globalCompositeOperation = "source-over";
    if (vignetteSize !== `${W}x${H}` || !vignette) {
      vignetteSize = `${W}x${H}`;
      vignette = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.75);
      vignette.addColorStop(0, "rgba(0,0,0,0)");
      vignette.addColorStop(1, "rgba(0,0,0,.85)");
    }
    const v = vignette;
    ctx.globalAlpha = cur.vignette * (1 - 0.5 * daylightAt(cur.hour));
    ctx.fillStyle = v;
    ctx.fillRect(0, 0, W, H);
    ctx.globalAlpha = 1;

    return moving;
  };
  /** The frame slid so `look` (across the Still) is mid-screen, never past the Still's edges. */
  function panned(f: Frame, look: number | null): Frame {
    const room = W - f.w;
    if (room >= 0 || look === null) return f;
    return { ...f, x: Math.min(0, Math.max(room, W / 2 - look * f.w)) };
  }
  /** The look a frame shows, clamped to what a frame of that size can reach. */
  const lookOf = (f: Frame) => (W / 2 - f.x) / f.w;
  // A sideways drag on the room (not a sticky or a control, which sit above
  // this surface) pans it. Vertical drags and pinches stay the browser's.
  let from: { id: number; x: number; y: number; look: number } | null = null;
  const onDown = (e: PointerEvent) => {
    if (!e.isPrimary || e.pointerType === "mouse" || !shown || shown.w <= W) return;
    from = { id: e.pointerId, x: e.clientX, y: e.clientY, look: lookOf(shown) };
  };
  const onMove = (e: PointerEvent) => {
    if (!from || e.pointerId !== from.id || !shown) return;
    const dx = e.clientX - from.x;
    if (!dragging) {
      if (Math.abs(dx) < 8 || Math.abs(dx) < Math.abs(e.clientY - from.y)) return;
      dragging = true;
      panSurface.setPointerCapture?.(e.pointerId);
    }
    // Held to what this screen can reach, so a drag back moves at once.
    const half = W / 2 / shown.w;
    dragLook = Math.min(1 - half, Math.max(half, from.look - dx / shown.w));
    wake();
  };
  const onUp = (e: PointerEvent) => {
    if (!from || e.pointerId !== from.id) return;
    from = null;
    if (dragging && dragLook !== null) vibeStore.getState().setLook(Math.round(dragLook * 1000) / 1000);
    dragging = false;
    dragLook = null;
  };
  panSurface.addEventListener("pointerdown", onDown);
  panSurface.addEventListener("pointermove", onMove);
  panSurface.addEventListener("pointerup", onUp);
  panSurface.addEventListener("pointercancel", onUp);
  // A resize clears the canvas: even a held room draws itself once more.
  const resize = () => {
    size();
    oneMore = true;
    wake();
  };
  window.addEventListener("resize", resize);
  wake();
  const offDrawing = onDrawingChange(wake);
  // Resting, the room wakes for anything that could change it: the store (a
  // statement, the clock's hour, a lamp), an image or mask arriving, reduced
  // motion turning off, or the chrome moving (measured now and then, as when drawing).
  const offStore = useRoomStore.subscribe(wake);
  assets.onLoad = wake;
  const chromeWatch = setInterval(() => {
    if (running || drawingHeld() || !clear) return;
    const now = chromeBand(H);
    if (now.top !== clear.top || now.bottom !== clear.bottom) wake();
  }, CHROME_EVERY_MS);
  return () => {
    offDrawing();
    offStore();
    clearInterval(chromeWatch);
    assets.onLoad = () => {};
    if (timer) clearTimeout(timer);
    cancelAnimationFrame(raf);
    setStillRect(null);
    setRoomSpots([]);
    window.removeEventListener("resize", resize);
    panSurface.removeEventListener("pointerdown", onDown);
    panSurface.removeEventListener("pointermove", onMove);
    panSurface.removeEventListener("pointerup", onUp);
    panSurface.removeEventListener("pointercancel", onUp);
    motionQuery?.removeEventListener?.("change", onMotion);
  };
}

export function RoomCanvas() {
  const ref = useRef<HTMLCanvasElement>(null);
  const surface = useRef<HTMLDivElement>(null);
  useEffect(() => startRoomRenderer(ref.current!, surface.current!), []);

  return (
    <>
      <canvas ref={ref} data-room-canvas className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden />
      {/* The bare room, under everything else: a sideways drag here pans it (see startRoomRenderer). */}
      <div ref={surface} data-room-pan className="absolute inset-0" style={{ touchAction: "pan-y pinch-zoom" }} aria-hidden />
    </>
  );
}
