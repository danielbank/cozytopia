/**
 * Marking: a vision model reads a plate (with a coordinate grid drawn on it)
 * and marks its Windows, Painted sky, Sky, Lamps and cup, as fractions of the
 * image.
 */

import sharp from "sharp";
import { askJson, type Gateway } from "./gateway";

export const MARK_MODEL = "anthropic/claude-sonnet-5.5";

export type Pt = [number, number];
export type Poly = Pt[];

export interface Marking {
  windows: { poly: Poly; open?: boolean; snapped?: number }[];
  paintedSky?: { look: string; cloud: number };
  sky?: Poly[];
  lamps: { name?: string; fixture: string; emitter: Pt; aim?: Pt; shade?: Poly }[];
  cup: Pt | null;
  /** Objects standing in front of the glass (a chair, a café table), outlined on a re-mark; kept dry like a shade. */
  front?: Poly[];
}

/** The size plates are marked and checked at. */
export const MARK_W = 1376;
export const MARK_H = 774;

export const MARK_PROMPT = `This is an illustrated cozy room. Magenta grid lines are every 0.05 in image-fraction coordinates (labels every 0.1: x along the top, y down the left). All coordinates you give are [x, y] fractions of the full image, 0–1 from the top-left, 3 decimals.

Mark the room for an app that draws weather in its windows and lights its lamps:
1. windows: every area where the outside view shows (window glass, or open-air openings). One polygon per pane or per opening, following the inner edge of the frame; exclude mullions/frames when they are thick. "open": true if it is an opening without glass.
2. paintedSky: what the painted sky seen through the windows already shows: look is one of "clear", "cloudy", "hazy", "sunset", "night", "none"; cloud is 0–1 cover.
3. sky: polygon(s) outlining the OPEN SKY seen through the windows: everything above the skyline (buildings, trees, hills, sea horizon are NOT sky). They will be intersected with the windows, so they may run over frames and bars freely. Follow the skyline closely, with enough points (often 15–40 along it). Empty list if no sky (e.g. underwater).
4. lamps: each light fixture inside the room. fixture is one of desk, floor, pendant, sconce, ceiling, candle. emitter: where the bulb is (inside the shade). aim: a point where most of its light lands. shade: a polygon of the lampshade outline (8–12 points).
5. cup: the point just above the drink (cup or mug), where steam would rise from; null if none.

Answer only JSON: {"windows":[{"poly":[[x,y],...],"open":false}],"paintedSky":{"look":"...","cloud":0.0},"sky":[[[x,y],...]],"lamps":[{"name":"...","fixture":"desk","emitter":[x,y],"aim":[x,y],"shade":[[x,y],...]}],"cup":[x,y]}`;

/**
 * Added on a re-mark when the check found cyan on objects in front of the
 * glass: mark whole panes and outline the objects instead of tracing the
 * glass around them. Only on a re-mark: as a first mark it left roof glass
 * uncovered more often than it helped.
 */
export const FRONT_PROMPT = `

Objects in front of the glass: mark each window's WHOLE glass up to the inner edge of its frame, as if nothing stood in front of it (simple shapes: usually 4 corners). Then add "front": a list of outline polygons (8–20 points each), one for each object that stands in front of the glass and hides part of it: furniture, a chair and anything draped on it, plants and their pots, books, the table and what's on it, the lamp. The app keeps those outlines dry, so outline them closely. Leave out thin things like a single stem.`;

/** What a re-mark adds to the prompt: the check's findings, and the front outlines when the findings name cyan on objects. */
export function remarkPrompt(findings: { kind: string; detail?: string }[]): string {
  const listed = findings.map((f) => `- ${f.kind}${f.detail ? `: ${f.detail}` : ""}`).join("\n");
  const front = findings.some((f) => f.kind === "cyan-off-glass") ? FRONT_PROMPT : "";
  return `${front}\n\nA check of an earlier marking of this picture found these problems. Avoid them this time:\n${listed}`;
}

/** The plate at marking size, and a copy with the magenta grid the prompt describes. */
export async function gridded(buf: Buffer): Promise<{ small: Buffer; grid: Buffer }> {
  const W = MARK_W,
    H = MARK_H;
  let svg = `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">`;
  for (let i = 1; i < 20; i++) {
    const f = i * 0.05,
      lab = i % 2 === 0,
      o = lab ? 0.47 : 0.2;
    svg += `<line x1="${f * W}" y1="0" x2="${f * W}" y2="${H}" stroke="#f0f" stroke-opacity="${o}"/><line x1="0" y1="${f * H}" x2="${W}" y2="${f * H}" stroke="#f0f" stroke-opacity="${o}"/>`;
    if (lab)
      svg += `<text x="${f * W + 2}" y="13" fill="#f0f" font-size="13" font-family="sans-serif">${f.toFixed(1)}</text><text x="2" y="${f * H + 14}" fill="#f0f" font-size="13" font-family="sans-serif">${f.toFixed(1)}</text>`;
  }
  svg += "</svg>";
  const small = await sharp(buf).resize(W, H).removeAlpha().toBuffer();
  const grid = await sharp(small)
    .composite([{ input: Buffer.from(svg) }])
    .png()
    .toBuffer();
  return { small, grid };
}

/** Pixel coordinates (a model sometimes answers in them) back to fractions. */
function fractions(o: unknown): unknown {
  if (Array.isArray(o) && o.length === 2 && o.every((v) => typeof v === "number")) {
    const [x, y] = o as [number, number];
    return [x > 1.001 ? x / MARK_W : x, y > 1.001 ? y / MARK_H : y];
  }
  if (Array.isArray(o)) return o.map(fractions);
  if (o && typeof o === "object") return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, fractions(v)]));
  return o;
}

export const complete = (a: Partial<Marking>) => (a.windows?.length ?? 0) > 0 && (a.lamps?.length ?? 0) > 0 && Array.isArray(a.cup);

/** Mark a plate; asks twice when the first answer is missing a window, a lamp or the cup. `extra` is appended to the prompt (a re-mark's findings). */
export async function mark(gw: Gateway, buf: Buffer, extra = ""): Promise<{ marking: Marking; ms: number; cost: number; tries: number }> {
  const { grid } = await gridded(buf);
  let marking: Marking | undefined,
    ms = 0,
    cost = 0,
    err: unknown;
  /** One ask. A retry, not parallel work: the second ask only happens when this one fails or comes back incomplete. */
  const attempt = async () => {
    try {
      const r = await askJson<Marking>(gw, MARK_MODEL, MARK_PROMPT + extra, { mime: "image/png", data: grid });
      marking = fractions(r.json) as Marking;
      marking.front = (marking.front ?? []).filter((p) => Array.isArray(p) && p.length >= 3);
      if (!marking.front.length) delete marking.front;
      ms += r.ms;
      cost += r.cost;
      return complete(marking);
    } catch (e) {
      err = e;
      return false;
    }
  };
  const tries = (await attempt()) ? 1 : (await attempt(), 2);
  if (!marking) throw err;
  return { marking, ms, cost, tries };
}
