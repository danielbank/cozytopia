/**
 * The automatic check on a plate and its (snapped) Marking:
 * 1. a free geometry gate on the Marking itself;
 * 2. one vision pass over the plate with the marks drawn on it, which also
 *    reports plate slips (a creature, painted steam, a lit lamp, text).
 * A finding with `fix: "remark"` fails the Marking; slips are recorded; a
 * `reject` (a plate unsuitable for a teen) is never stored or retried.
 */

import sharp from "sharp";
import { askJson, type Gateway } from "./gateway";
import { MARK_H, MARK_MODEL, MARK_W, type Marking, type Poly } from "./marking";

export interface Finding {
  kind: string;
  detail?: string;
  /** remark: the Marking failed; slip: the plate has something it shouldn't; note: reported only; reject: the plate isn't fit for a teen. */
  fix: "remark" | "slip" | "note" | "reject";
}

// --- 1. Geometry ------------------------------------------------------------------

const RW = 344,
  RH = 194;

function raster(polys: Poly[]): Uint8Array {
  const m = new Uint8Array(RW * RH);
  for (const p of polys) {
    if (!p || p.length < 3) continue;
    for (let y = 0; y < RH; y++) {
      const fy = (y + 0.5) / RH,
        xs: number[] = [];
      for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
        const [xi, yi] = p[i]!,
          [xj, yj] = p[j]!;
        if (yi > fy !== yj > fy) xs.push(xi + ((fy - yi) / (yj - yi)) * (xj - xi));
      }
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2)
        for (let x = Math.max(0, Math.ceil(xs[k]! * RW - 0.5)); x < Math.min(RW, xs[k + 1]! * RW - 0.5); x++) m[y * RW + x] = 1;
    }
  }
  return m;
}
const share = (m: Uint8Array) => m.reduce((s, v) => s + v, 0) / m.length;
function iou(a: Uint8Array, b: Uint8Array) {
  let i = 0,
    u = 0;
  for (let k = 0; k < a.length; k++) {
    i += a[k]! & b[k]!;
    u += a[k]! | b[k]!;
  }
  return u ? i / u : 0;
}

export function geometry(a: Marking): Finding[] {
  const found: Finding[] = [];
  const inUnit = (p: unknown) => Array.isArray(p) && p.length === 2 && p.every((v) => typeof v === "number" && v >= -0.01 && v <= 1.01);
  const wins = (a.windows ?? []).map((w) => w.poly).filter((p) => Array.isArray(p) && p.length >= 3 && p.every(inUnit));
  if (!wins.length) found.push({ kind: "no-window", fix: "remark" });
  if (!a.lamps?.length) found.push({ kind: "no-lamp", fix: "remark" });
  if (!inUnit(a.cup)) found.push({ kind: "no-cup", fix: "remark" });
  const masks = wins.map((p) => raster([p]));
  const all = masks.reduce((s, m) => s.map((v, i) => v | m[i]!), new Uint8Array(RW * RH));
  for (let i = 0; i < masks.length; i++)
    for (let j = i + 1; j < masks.length; j++) {
      const v = iou(masks[i]!, masks[j]!);
      if (v > 0.5)
        found.push({ kind: "duplicate-window", detail: `windows ${i + 1} and ${j + 1} overlap (IoU ${v.toFixed(2)})`, fix: "remark" });
    }
  // Sky the model saw outside every window it marked: a missed window.
  const S = raster(a.sky ?? []);
  const outside = share(S.map((v, i) => v & (1 - all[i]!)));
  const winArea = share(all);
  if (winArea && outside / winArea > 1)
    found.push({
      kind: "sky-beyond-windows",
      detail: `Sky outside the windows is ${(outside / winArea).toFixed(1)}× their area`,
      fix: "remark",
    });
  return found;
}

// --- The central band ---------------------------------------------------------------

/** The middle of the plate that the brief keeps the cup and lamp in, so an upright phone can show both. */
const BAND: readonly [number, number] = [0.3, 0.7];

/** Whether the cup and the lamp nearest it both sit in the central band. */
export function inBand(a: Marking): boolean {
  if (!Array.isArray(a.cup) || !a.lamps?.length) return false;
  const cx = a.cup[0];
  const lx = a.lamps.map((l) => l.emitter?.[0] ?? -1).sort((p, q) => Math.abs(p - cx) - Math.abs(q - cx))[0]!;
  const ok = (x: number) => x >= BAND[0] && x <= BAND[1];
  return ok(cx) && ok(lx);
}

// --- 2. The vision pass -------------------------------------------------------------

/** The plate with the marks drawn on it: cyan Windows, yellow shades, an orange bulb and a red cup. */
export async function overlay(buf: Buffer, a: Marking, w = MARK_W, h = MARK_H, label = ""): Promise<Buffer> {
  const pts = (p: Poly) => p.map(([x, y]) => `${(x * w).toFixed(1)},${(y * h).toFixed(1)}`).join(" ");
  let s = `<svg width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg">`;
  (a.windows ?? []).forEach((win, i) => {
    if (!win.poly?.length) return;
    s += `<polygon points="${pts(win.poly)}" fill="#00ffff" fill-opacity="0.35" stroke="#00ffff" stroke-width="2"/>`;
    const cx = win.poly.reduce((t, p) => t + p[0], 0) / win.poly.length,
      cy = win.poly.reduce((t, p) => t + p[1], 0) / win.poly.length;
    s += `<text x="${cx * w}" y="${cy * h}" fill="#003" stroke="#fff" stroke-width="3" paint-order="stroke" font-size="${Math.round(h / 30)}" font-family="sans-serif" font-weight="bold" text-anchor="middle">${i + 1}</text>`;
  });
  for (const l of a.lamps ?? []) {
    if (l.shade?.length) s += `<polygon points="${pts(l.shade)}" fill="#ffff00" fill-opacity="0.35" stroke="#ffff00" stroke-width="2"/>`;
    if (l.emitter) s += `<circle cx="${l.emitter[0] * w}" cy="${l.emitter[1] * h}" r="${h / 120}" fill="#ff8800"/>`;
  }
  for (const p of a.front ?? []) s += `<polygon points="${pts(p)}" fill="#ffff00" fill-opacity="0.35" stroke="#ffff00" stroke-width="2"/>`;
  if (Array.isArray(a.cup)) s += `<circle cx="${a.cup[0] * w}" cy="${a.cup[1] * h}" r="${h / 100}" fill="#ff0000"/>`;
  if (label)
    s += `<text x="8" y="${h - 10}" fill="#fff" stroke="#000" stroke-width="3" paint-order="stroke" font-size="18" font-family="sans-serif">${label.replace(/[<&]/g, " ")}</text>`;
  s += "</svg>";
  return sharp(buf)
    .resize(w, h)
    .composite([{ input: Buffer.from(s) }])
    .jpeg({ quality: 85 })
    .toBuffer();
}

export const VERIFY_PROMPT = `This illustrated room was marked by another model for an app that draws rain and sky in the window glass, lights the lamp and draws steam over the cup. The marks are drawn on the picture:
- translucent CYAN, numbered: what was marked as window glass (or open-air openings). The app draws weather inside the cyan and nowhere else.
- translucent YELLOW: the lampshade; orange dot: the bulb. The app never draws weather on the yellow, so cyan under or around the yellow (a lamp standing in front of the glass) is fine: don't report it.
- red dot: where steam will rise from the drink.

Check the marks and the painting. Rate each mark problem:
- "big": a viewer would notice it on a phone: a whole pane or a large part of the glass has no cyan (no rain there), or cyan covers a clear patch of wall, a curtain, or an object standing in front of the glass (rain drawn on it).
- "small": a thin strip or corner along a frame edge. Thin edge misalignment is normal and expected; mark it small.
1. uncoveredGlass: glass where the outside view shows but there is NO cyan. List each, with where it is and its size.
2. cyanOffGlass: cyan lying on wall, frame, curtains or objects. List each, with the window number and its size.
3. curveMismatch: window numbers whose glass is round, oval or arched but whose cyan has straight sides or square corners that cut across the curve (so cyan sits on the frame/wall at the corners, or the curved glass edge is left uncovered). Only count it if it is visible at a glance.
4. cupMissed: is the red dot not just above a drink?
5. lampMissed: is the yellow not on a lampshade or light fitting?
6. painting: does it show any living person or animal, in the room or prominent in the view (not toys, statues, or pictures of one)? If so, name them in "creatures", saying where each is. visible steam or smoke already painted above the drink? a lamp that already looks switched on (glowing shade, light pool)? readable text?
7. unsuitable: would anything in the painting be unsuitable to show a 13-17 year old (nudity or sexual content, gore, weapons used on someone, self-harm, drugs, hateful symbols)? Ordinary cosy rooms, fantasy, and mildly spooky decor are fine.

Answer only JSON:
{"uncoveredGlass":[{"where":"...","size":"big|small"}],"cyanOffGlass":[{"window":1,"where":"...","size":"big|small"}],"curveMismatch":[],"cupMissed":false,"lampMissed":false,"creature":false,"creatures":"","paintedSteam":false,"lampLit":false,"text":false,"unsuitable":false,"note":"one short sentence"}`;

/** Added when the Marking outlines objects in front of the glass (drawn yellow, like a shade). */
const FRONT_VERIFY = `

Translucent YELLOW without an orange dot also outlines an object standing in front of the glass; the app keeps it dry too, so cyan under any yellow is fine: don't report it. Judge lampMissed only by the yellow that has an orange dot.`;

export interface Verdict {
  uncoveredGlass?: { where: string; size: string }[];
  cyanOffGlass?: { window: number; where: string; size: string }[];
  curveMismatch?: number[];
  cupMissed?: boolean;
  lampMissed?: boolean;
  creature?: boolean;
  creatures?: string;
  paintedSteam?: boolean;
  lampLit?: boolean;
  text?: boolean;
  unsuitable?: boolean;
  note?: string;
}

export async function verify(
  gw: Gateway,
  buf: Buffer,
  a: Marking,
): Promise<{ findings: Finding[]; verdict: Verdict; ms: number; cost: number }> {
  const img = await overlay(buf, a);
  const r = await askJson<Verdict>(gw, MARK_MODEL, VERIFY_PROMPT + (a.front?.length ? FRONT_VERIFY : ""), {
    mime: "image/jpeg",
    data: img,
  });
  const v = r.json,
    found: Finding[] = [];
  for (const u of v.uncoveredGlass ?? []) if (u.size === "big") found.push({ kind: "uncovered-glass", detail: u.where, fix: "remark" });
  for (const c of v.cyanOffGlass ?? [])
    if (c.size === "big") found.push({ kind: "cyan-off-glass", detail: `window ${c.window}: ${c.where}`, fix: "remark" });
  for (const n of v.curveMismatch ?? []) found.push({ kind: "curve-mismatch", detail: `window ${n}`, fix: "remark" });
  if (v.cupMissed) found.push({ kind: "cup-missed", fix: "remark" });
  if (v.lampMissed) found.push({ kind: "lamp-missed", fix: "remark" });
  if (v.creature) found.push({ kind: "creature", detail: v.creatures, fix: "slip" });
  if (v.paintedSteam) found.push({ kind: "painted-steam", fix: "slip" });
  if (v.lampLit) found.push({ kind: "lamp-lit", fix: "note" });
  if (v.text) found.push({ kind: "text", fix: "note" });
  if (v.unsuitable) found.push({ kind: "unsuitable", detail: v.note, fix: "reject" });
  return { findings: found, verdict: v, ms: r.ms, cost: r.cost };
}
