/**
 * The Sky: what shows in the open sky seen through the Windows. Stars on a
 * clear night, thinned by cloud, and a grey cloud Veil when it rains, snows or
 * the sky is overcast. Both are cut to the Sky (the Still's marked sky,
 * within the glass) by the Room canvas; nothing here knows about masks.
 *
 * No individual clouds are drawn, and drawn weather never contradicts the
 * Still's Painted sky: a sky painted cloudy shows no stars.
 */

export type PaintedSky = { look: string; cloud: number };

/** How many stars and how much Veil show, both 0–1. */
export interface SkyLook {
  stars: number;
  veil: number;
}

/** A Painted sky this cloudy never shows stars. */
const PAINTED_OVERCAST = 0.5;
/** On a dry day the Veil fades in between these covers (it reads as overcast, not as a few clouds). */
const VEIL_FROM = 0.6;
const VEIL_FULL = 0.8;

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
const smooth = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/**
 * How much shows in the Sky.
 * - `cover`: the room's cloud cover, rain and snow's own cloud included (`cloudCover`).
 * - `falling`: how hard rain or snow falls, 0–1.
 * - `dark`: 0 by day … 1 at night.
 */
export function skyLook(cover: number, falling: number, dark: number, painted?: PaintedSky): SkyLook {
  const paintedCloud = painted?.look === "cloudy" ? painted.cloud : 0;
  // Stars come out from dusk (full by deep night) and thin as cloud thickens.
  const night = smooth(0.35, 0.85, dark);
  const stars = paintedCloud >= PAINTED_OVERCAST ? 0 : night * Math.pow(1 - clamp01(Math.max(cover, paintedCloud)), 2);
  // The Veil: always with rain or snow, otherwise only once the sky is overcast.
  const veil = falling > 0.03 ? clamp01(cover) : clamp01(cover) * smooth(VEIL_FROM, VEIL_FULL, cover);
  return { stars, veil };
}

// --- Drawing --------------------------------------------------------------------

type Box = { x: number; y: number; w: number; h: number };

interface Star {
  /** Position as fractions of the Still. */
  x: number;
  y: number;
  /** Drawn diameter in px at 900px of Still height. */
  size: number;
  phase: number;
  rate: number;
  tint: string;
}

/** A small seeded generator, so a room's stars are the same every visit. */
function seeded(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) % 100000) / 100000;
  };
}

const hash = (str: string) => [...str].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) | 0, 7);

/**
 * The stars over a Sky's bounds (fractions of the Still). `density` is the
 * room's: 0.1 for a big city's few, 0.9 for a remote valley's hundreds.
 */
export function starField(sky: Box, density: number, seed: string): Star[] {
  const r = seeded(hash(seed));
  const d = clamp01(density);
  const n = Math.round((40 + d * d * 1400) * Math.max(0.05, sky.w * sky.h) * 4);
  return Array.from({ length: n }, () => {
    const bright = r();
    const tone = r();
    return {
      x: sky.x + r() * sky.w,
      y: sky.y + r() * sky.h,
      size: bright > 0.97 ? 1.9 + r() * 0.8 : bright > 0.85 ? 1.2 + r() * 0.5 : 0.6 + r() * 0.5,
      phase: r() * Math.PI * 2,
      rate: 0.6 + r() * 2.2,
      tint: tone > 0.8 ? "255,236,214" : tone < 0.2 ? "214,226,255" : "246,246,255",
    };
  });
}

/**
 * Draw the stars onto `g` at `alpha` (from `skyLook`). `r` is the Still on
 * screen; `sky` the Sky's bounds as fractions of the Still. Stars fade toward
 * the horizon and twinkle unless motion is reduced.
 */
export function drawStars(
  g: CanvasRenderingContext2D,
  stars: readonly Star[],
  r: Box,
  sky: Box,
  alpha: number,
  t: number,
  reduced: boolean,
) {
  if (alpha < 0.01) return;
  const top = r.y + sky.y * r.h,
    height = Math.max(1, sky.h * r.h);
  const unit = Math.max(0.7, r.h / 900);
  for (const s of stars) {
    const x = r.x + s.x * r.w,
      y = r.y + s.y * r.h;
    const high = 1 - (y - top) / height; // 1 at the top of the Sky
    const tw = reduced ? 1 : 0.65 + 0.35 * Math.sin(t * s.rate + s.phase);
    const a = alpha * tw * (0.25 + 0.75 * Math.pow(Math.max(0, high), 0.7));
    if (a < 0.01) continue;
    const size = s.size * unit;
    if (s.size > 1.8) {
      const glow = g.createRadialGradient(x, y, 0, x, y, size * 3);
      glow.addColorStop(0, `rgba(240,240,255,${(a * 0.35).toFixed(3)})`);
      glow.addColorStop(1, "rgba(240,240,255,0)");
      g.fillStyle = glow;
      g.fillRect(x - size * 3, y - size * 3, size * 6, size * 6);
    }
    g.fillStyle = `rgba(${s.tint},${a.toFixed(3)})`;
    g.beginPath();
    g.arc(x, y, size * 0.5, 0, Math.PI * 2);
    g.fill();
  }
}

/** A tiling, softly blurred noise for the Veil's slow mottling. */
export function veilTexture(): HTMLCanvasElement {
  const small = document.createElement("canvas");
  small.width = small.height = 32;
  const sg = small.getContext("2d")!;
  const d = sg.createImageData(32, 32);
  const r = seeded(4242);
  for (let i = 0; i < d.data.length; i += 4) {
    d.data[i] = d.data[i + 1] = d.data[i + 2] = 255;
    d.data[i + 3] = Math.floor(r() * 255);
  }
  sg.putImageData(d, 0, 0);
  // Blur a 3×3 tiling and keep the middle, so the blur wraps and the tile repeats seamlessly.
  const big = document.createElement("canvas");
  big.width = big.height = 1536;
  const bg = big.getContext("2d")!;
  bg.filter = "blur(28px)";
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) bg.drawImage(small, i * 512, j * 512, 512, 512);
  const c = document.createElement("canvas");
  c.width = c.height = 512;
  c.getContext("2d")!.drawImage(big, 512, 512, 512, 512, 0, 0, 512, 512);
  return c;
}

type Rgb = [number, number, number];
const mix = (a: Rgb, b: Rgb, u: number): Rgb => [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u];
const css = (c: Rgb) => `rgb(${c.map(Math.round).join(",")})`;

/**
 * Draw the Veil onto `g`: an overcast sheet over the Sky, darker at the top,
 * with a mottling that drifts with the wind. Grey by day, greyer in rain,
 * blue-grey at night. `tex` is a `veilTexture()`; `tinted` caches it in one colour.
 */
export function drawVeil(
  g: CanvasRenderingContext2D,
  r: Box,
  sky: Box,
  o: { veil: number; falling: number; dark: number; wind: number; t: number; tinted: (rgb: Rgb) => HTMLCanvasElement },
) {
  if (o.veil < 0.01) return;
  const sb = { x: r.x + sky.x * r.w, y: r.y + sky.y * r.h, w: sky.w * r.w, h: sky.h * r.h };
  const storm = clamp01(o.falling * 1.2);
  const body = mix(mix([192, 198, 210], [122, 128, 142], storm), mix([60, 64, 84], [44, 48, 62], storm), o.dark);
  const light = mix(mix([255, 255, 255], [208, 212, 222], storm), mix([116, 120, 146], [80, 84, 100], storm), o.dark);
  g.save();
  const grad = g.createLinearGradient(0, sb.y, 0, sb.y + sb.h);
  grad.addColorStop(0, css(body));
  grad.addColorStop(1, css(mix(body, light, 0.6)));
  g.globalAlpha = Math.min(0.9, o.veil * 0.8);
  g.fillStyle = grad;
  g.fillRect(sb.x, sb.y, sb.w, sb.h);
  const size = Math.max(sb.w, sb.h) * 0.9;
  const speed = (0.006 + Math.abs(o.wind) * 0.025) * Math.sign(o.wind || 1) * sb.w * 0.5;
  const ox = (((o.t * speed) % size) + size) % size;
  g.globalAlpha = Math.min(0.7, o.veil * 0.6);
  const tex = o.tinted(mix(body, [0, 0, 0], 0.15));
  for (let x = sb.x - size + ox; x < sb.x + sb.w; x += size)
    for (let y = sb.y; y < sb.y + sb.h; y += size) g.drawImage(tex, x, y, size, size);
  g.restore();
}
