/**
 * The Window snap: GrabCut fits each marked Window to the painted glass, so a
 * coarse polygon on a round pane, or one running over paper taped to the
 * glass, follows the glass instead. Near a Lamp's shade the model's polygon
 * is kept, since the renderer leaves the shade dry and a snap there cuts
 * notches into the view.
 */

import { createRequire } from "node:module";
import sharp from "sharp";
import { MARK_H, MARK_W, type Marking, type Poly } from "./marking";

// opencv.js ships no usable types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type CV = any;
let cvReady: Promise<{ cv: CV }> | undefined;

/**
 * opencv.js, loaded once (its WASM runtime takes a moment to start). Required
 * as CommonJS and kept boxed: the module object has a `then` of its own, so
 * `import()`, `await` or a promise resolving to it chokes.
 */
async function opencv(): Promise<CV> {
  cvReady ??= new Promise((resolve, reject) => {
    const loaded: CV = createRequire(import.meta.url)("@techstark/opencv-js");
    if (loaded.Mat) resolve({ cv: loaded });
    // A promise of the module: take it in a callback, never by `await`.
    else if (typeof loaded.then === "function") loaded.then((cv: CV) => resolve({ cv }), reject);
    else loaded.onRuntimeInitialized = () => resolve({ cv: loaded });
  });
  return (await cvReady).cv;
}

/** Snapping runs at half the marking size: fast (0.1–2 s a plate) and as good. */
const W = Math.round(MARK_W / 2),
  H = Math.round(MARK_H / 2);
/** The share of a polygon's size it's shrunk by to seed "certainly glass": small, so a square drawn over a round pane stays open. */
const CORE = 0.3;

function fill(cv: CV, polys: Poly[]) {
  const m = cv.Mat.zeros(H, W, cv.CV_8UC1);
  for (const p of polys) {
    if (p.length < 3) continue;
    const pts = cv.matFromArray(
      p.length,
      1,
      cv.CV_32SC2,
      p.flatMap(([x, y]) => [Math.round(x * W), Math.round(y * H)]),
    );
    const v = new cv.MatVector();
    v.push_back(pts);
    cv.fillPoly(m, v, new cv.Scalar(255));
    pts.delete();
    v.delete();
  }
  return m;
}

export async function snapWindows(buf: Buffer, marking: Marking): Promise<Marking["windows"]> {
  // The plate's resize runs on sharp's worker threads while opencv.js starts (on a cold instance).
  // sharp goes first: opencv's first call loads the module synchronously, which would hold back the resize.
  const [{ data }, cv] = await Promise.all([sharp(buf).resize(W, H).removeAlpha().raw().toBuffer({ resolveWithObject: true }), opencv()]);
  // Around each shade and each object in front of the glass (a little wider), the model's polygon stands.
  const shades = fill(cv, [...marking.lamps.map((l) => l.shade ?? []), ...(marking.front ?? [])]);
  const ks = cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(9, 9));
  cv.dilate(shades, shades, ks);
  ks.delete();

  const out: Marking["windows"] = [];
  for (const win of marking.windows) {
    const p = win.poly;
    const P = fill(cv, [p]);
    const xs = p.map((q) => q[0] * W),
      ys = p.map((q) => q[1] * H);
    const bw = Math.max(...xs) - Math.min(...xs),
      bh = Math.max(...ys) - Math.min(...ys);
    const d = Math.max(3, Math.round(Math.min(bw, bh) * 0.12));
    const dc = Math.max(d, Math.round(Math.min(bw, bh) * CORE));
    const k = cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(2 * d + 1, 2 * d + 1));
    const kc = cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(2 * dc + 1, 2 * dc + 1));
    const Pe = new cv.Mat(),
      Pd = new cv.Mat();
    cv.erode(P, Pe, kc);
    cv.dilate(P, Pd, k);
    const x0 = Math.max(0, Math.floor(Math.min(...xs) - 2 * d)),
      y0 = Math.max(0, Math.floor(Math.min(...ys) - 2 * d));
    const x1 = Math.min(W, Math.ceil(Math.max(...xs) + 2 * d)),
      y1 = Math.min(H, Math.ceil(Math.max(...ys) + 2 * d));
    const rw = x1 - x0,
      rh = y1 - y0;
    const sj = new Uint8Array(rw * rh * 3),
      mk = new Uint8Array(rw * rh);
    for (let y = 0; y < rh; y++) {
      sj.set(data.subarray(((y + y0) * W + x0) * 3, ((y + y0) * W + x1) * 3), y * rw * 3);
      for (let x = 0; x < rw; x++) {
        const i = (y + y0) * W + x + x0;
        mk[y * rw + x] = Pe.data[i] ? cv.GC_FGD : P.data[i] ? cv.GC_PR_FGD : Pd.data[i] ? cv.GC_PR_BGD : cv.GC_BGD;
      }
    }
    const sub = cv.matFromArray(rh, rw, cv.CV_8UC3, sj),
      mm = cv.matFromArray(rh, rw, cv.CV_8UC1, mk),
      bg = new cv.Mat(),
      fg = new cv.Mat();
    let poly = p,
      snapped = 0;
    try {
      cv.grabCut(sub, mm, new cv.Rect(), bg, fg, 3, cv.GC_INIT_WITH_MASK);
      const res = new cv.Mat(rh, rw, cv.CV_8UC1);
      for (let y = 0; y < rh; y++)
        for (let x = 0; x < rw; x++) {
          const v = mm.data[y * rw + x],
            i = (y + y0) * W + x + x0;
          res.data[y * rw + x] = v === cv.GC_FGD || v === cv.GC_PR_FGD || (P.data[i] && shades.data[i]) ? 255 : 0;
        }
      const k5 = cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(5, 5));
      cv.morphologyEx(res, res, cv.MORPH_OPEN, k5);
      cv.morphologyEx(res, res, cv.MORPH_CLOSE, k5);
      k5.delete();
      const cs = new cv.MatVector(),
        hi = new cv.Mat();
      cv.findContours(res, cs, hi, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE);
      let best = -1,
        ba = 0;
      for (let c = 0; c < cs.size(); c++) {
        const a = cv.contourArea(cs.get(c));
        if (a > ba) {
          ba = a;
          best = c;
        }
      }
      if (best >= 0) {
        const ap = new cv.Mat();
        cv.approxPolyDP(cs.get(best), ap, 1.5, true);
        const q: Poly = [];
        for (let j = 0; j < ap.rows; j++)
          q.push([+((ap.data32S[j * 2] + x0) / W).toFixed(4), +((ap.data32S[j * 2 + 1] + y0) / H).toFixed(4)]);
        ap.delete();
        const pa = cv.countNonZero(P);
        // Keep the snap only when it stays near the model's polygon.
        if (q.length >= 3 && ba > 0.6 * pa && ba < 1.6 * pa) {
          poly = q;
          snapped = +(ba / pa).toFixed(2);
        }
      }
      res.delete();
      cs.delete();
      hi.delete();
    } catch {
      // GrabCut can refuse a degenerate seed (all one label): keep the model's polygon.
    }
    out.push({ ...win, poly, snapped });
    for (const x of [P, Pe, Pd, k, kc, sub, mm, bg, fg]) x.delete();
  }
  shades.delete();
  return out;
}
