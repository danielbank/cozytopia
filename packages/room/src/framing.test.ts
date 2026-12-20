import { describe, expect, it } from "vitest";
import { MIN_HEIGHT, frameStill, keepSpans, type Frame, type Span } from "./framing";

const PHONE = [390, 844] as const;
const ROOM = [1376, 768] as const;
const frame = (keep: Span[] = [], focusX?: number) => frameStill(...PHONE, ...ROOM, keep, focusX);
/** A span to keep; its least is its middle unless given. */
const span = (from: number, to: number, least: [number, number] = [(from + to) / 2, (from + to) / 2]): Span => ({ from, to, least });
/** The share of the Still's width in view, as [from, to]. */
const inView = (f: Frame) => [-f.x / f.w, (PHONE[0] - f.x) / f.w];

describe("frameStill", () => {
  it("is plain cover on a wide screen, whatever there is to keep", () => {
    expect(frameStill(1920, 1080, 1600, 900, [span(0, 0.1), span(0.9, 1)], 0.2)).toEqual({ x: 0, y: 0, w: 1920, h: 1080 });
  });

  it("zooms an upright phone out to the minimum height, centred on the focus when there's nothing to keep", () => {
    const f = frame([], 0.33);
    expect(f.h).toBeCloseTo(MIN_HEIGHT * 844);
    expect(PHONE[0] / 2 - f.x).toBeCloseTo(0.33 * f.w);
    const [a, b] = inView(f);
    expect(b - a).toBeGreaterThan(0.4); // a little under half the room, not a quarter
  });

  it("never pulls an edge of the Still into view", () => {
    expect(frame([], 0).x).toBe(0);
    const f = frame([], 1);
    expect(f.x + f.w).toBeCloseTo(PHONE[0]);
  });

  it("zooms out even when the cup and lamp would fit at full height, keeping them in view", () => {
    const f = frame([span(0.63, 0.71), span(0.73, 0.87)], 0.33);
    expect(f.h).toBeCloseTo(MIN_HEIGHT * 844);
    const [a, b] = inView(f);
    expect(a).toBeLessThanOrEqual(0.63);
    expect(b).toBeGreaterThanOrEqual(0.87 - 1e-9);
  });

  it("falls back to the least of a span that can't all fit at the minimum height", () => {
    const f = frame([span(0.5, 0.58, [0.52, 0.56]), span(0.85, 0.99, [0.9, 0.94])]); // a cup, and a lamp whose shade can't all fit
    expect(f.h).toBeCloseTo(MIN_HEIGHT * 844);
    const [a, b] = inView(f);
    expect(a).toBeLessThanOrEqual(0.52);
    expect(b).toBeGreaterThanOrEqual(0.94 - 1e-9);
  });

  it("leans toward what can't fit even at the minimum height", () => {
    const f = frame([span(0.24, 0.32), span(0.85, 0.99, [0.9, 0.94])]); // a cup, then a lamp too far to the right
    expect(f.h).toBeCloseTo(MIN_HEIGHT * 844);
    const [a, b] = inView(f);
    expect(a).toBeCloseTo(0.24); // the cup at the left edge, the view reaching toward the lamp
    expect(b).toBeLessThan(0.85);
  });

  it("zooms a wider screen out just enough to fit what doesn't fit at full height", () => {
    const f = frameStill(800, 844, ...ROOM, [span(0.2, 0.85)]); // about 53% in view at full height: not upright-narrow
    expect(f.h).toBeLessThan(844);
    expect(f.h).toBeGreaterThan(MIN_HEIGHT * 844);
    const a = -f.x / f.w,
      b = (800 - f.x) / f.w;
    expect(a).toBeCloseTo(0.2);
    expect(b).toBeCloseTo(0.85);
  });
});

describe("frameStill around the chrome", () => {
  const SLIP = { top: 100, bottom: 680 }; // a top bar and a slip over the bottom fifth
  const cupAt = (x: number) => span(x - 0.04, x + 0.04, [x - 0.02, x + 0.02]);
  const withY = (s: Span, y: number): Span => ({ ...s, y });

  it("keeps a low cup clear of the slip", () => {
    const f = frameStill(...PHONE, ...ROOM, [withY(cupAt(0.4), 0.82)], 0.5, SLIP);
    expect(f.h).toBeCloseTo(MIN_HEIGHT * 844);
    const cupY = f.y + 0.82 * f.h;
    expect(cupY).toBeLessThanOrEqual(SLIP.bottom - 0.08 * f.h + 1e-6);
  });

  it("doesn't shrink past the minimum height for the chrome", () => {
    const f = frameStill(...PHONE, ...ROOM, [withY(cupAt(0.4), 0.6)], 0.5, SLIP);
    expect(f.h).toBeCloseTo(MIN_HEIGHT * 844);
    expect(f.w).toEqual(frameStill(...PHONE, ...ROOM, [withY(cupAt(0.4), 0.6)], 0.5).w);
  });

  it("lifts a zoomed-out room so its cup clears the slip instead of centring it", () => {
    const keep = [withY(span(0.3, 0.38, [0.32, 0.36]), 0.97), withY(span(0.6, 0.74, [0.65, 0.69]), 0.5)];
    const f = frameStill(...PHONE, ...ROOM, keep, 0.5, SLIP);
    expect(f.y).toBeLessThan((844 - f.h) / 2);
    expect(f.y + 0.97 * f.h).toBeLessThanOrEqual(SLIP.bottom);
  });

  it("tucks a zoomed-out room's spare height behind the slip, not in an open band above", () => {
    // Cup and lamp far apart: zoomed out. The top bar tucked away: nothing hides a band at the top.
    const keep = [withY(span(0.35, 0.43, [0.37, 0.41]), 0.6), withY(span(0.55, 0.69, [0.6, 0.64]), 0.45)];
    const tucked = { top: 0, bottom: 680 };
    const f = frameStill(...PHONE, ...ROOM, keep, 0.5, tucked);
    const gap = 844 - f.h;
    expect(gap).toBeGreaterThan(0);
    // As much of the gap as the slip covers goes under it; only the rest shows above.
    expect(f.y).toBeCloseTo(Math.max(0, gap - (844 - tucked.bottom)));
    // With the top bar showing, the room still starts at the top, under the bar.
    expect(frameStill(...PHONE, ...ROOM, keep, 0.5, SLIP).y).toBeCloseTo(Math.max(0, gap - (844 - SLIP.bottom)));
  });

  it("clears the cup before the lamp when it can't clear both", () => {
    const keep = [withY(cupAt(0.4), 0.95), withY(span(0.38, 0.5, [0.42, 0.46]), 0.05)];
    const f = frameStill(...PHONE, ...ROOM, keep, 0.5, { top: 300, bottom: 600 });
    expect(f.y + 0.95 * f.h).toBeLessThanOrEqual(600);
  });

  it("never moves a laptop's room for the chrome", () => {
    const keep = [withY(span(0.4, 0.48, [0.42, 0.46]), 0.9)];
    expect(frameStill(1440, 900, ...ROOM, keep, 0.5, { top: 60, bottom: 700 })).toEqual(frameStill(1440, 900, ...ROOM, keep, 0.5));
  });
});

describe("keepSpans", () => {
  const glass = (from: number, to: number, n = 20) =>
    Array.from({ length: n }, (_, c) => ((c + 0.5) / n >= from && (c + 0.5) / n < to ? 1 : 0));

  it("keeps the cups, then the lamps, then a strip of window beside them", () => {
    const [cup, lamp, strip] = keepSpans([{ x: 0.67, y: 0.7 }], [{ x: 0.8, y: 0.5 }], glass(0.15, 0.5));
    expect(cup!.from).toBeCloseTo(0.63);
    expect(cup!.y).toBe(0.7);
    expect(strip!.y).toBeUndefined();
    expect(cup!.least).toEqual([expect.closeTo(0.65), expect.closeTo(0.69)]);
    expect(lamp!.to).toBeCloseTo(0.87);
    expect(strip!.from).toBeCloseTo(0.4);
    expect(strip!.to).toBeCloseTo(0.5);
    expect(strip!.least).toEqual([expect.closeTo(0.47), expect.closeTo(0.5)]);
  });

  it("needs no strip when the window is already among the cup and lamp", () => {
    expect(keepSpans([{ x: 0.3, y: 0.7 }], [{ x: 0.6, y: 0.5 }], glass(0.4, 0.5))).toHaveLength(2);
  });

  it("keeps nothing extra without glass", () => {
    expect(keepSpans([{ x: 0.5, y: 0.7 }], [], undefined)).toHaveLength(1);
    expect(keepSpans([], [], glass(0, 0))).toEqual([]);
  });
});
