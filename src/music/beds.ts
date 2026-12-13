/**
 * Beds: recorded ambience loops (rain, vinyl crackle, fireplace, wind) played so
 * they never sound like a loop:
 *
 * - segments of the recording start at random offsets and overlap with a
 *   multi-second crossfade, so there's no audible seam or fixed cycle;
 * - a very slow level drift keeps the texture breathing;
 * - a gentle high cut removes the hiss that makes rain fatiguing.
 *
 * Files live in `public/ambience/<bed>.webm` (Opus) with a `.m4a` fallback
 * for browsers that can't decode Opus. A Bed loads only once it's turned up.
 */

import * as Tone from "tone";

export type BedName = "rain" | "crackle" | "fireplace" | "wind";
export const BED_NAMES: readonly BedName[] = ["rain", "crackle", "fireplace", "wind"];

export type BedStatus = "idle" | "loading" | "ready" | "missing";

export interface Bed {
  setLevel(level: number): void;
  start(): void;
  stop(): void;
  status(): BedStatus;
  onStatus(cb: (s: BedStatus) => void): void;
  dispose(): void;
}

/** Per-Bed loudness ceiling and high-cut, tuned by ear. */
const BED_TUNING: Record<BedName, { max: number; cut: number }> = {
  rain: { max: 0.7, cut: 5000 },
  crackle: { max: 0.5, cut: 7000 },
  fireplace: { max: 0.6, cut: 6000 },
  wind: { max: 0.5, cut: 4500 },
};

const SEGMENT = 40; // seconds of each segment before the next takes over
const XFADE = 4; // overlap, seconds

function preferredUrl(name: BedName): string[] {
  const opus =
    typeof Audio !== "undefined" && new Audio().canPlayType('audio/webm; codecs="opus"') !== "";
  const webm = `/ambience/${name}.webm`;
  const m4a = `/ambience/${name}.m4a`;
  return opus ? [webm, m4a] : [m4a, webm];
}

function loadFirst(urls: string[]): Promise<Tone.ToneAudioBuffer> {
  return urls.reduce<Promise<Tone.ToneAudioBuffer>>(
    (p, url) => p.catch(() => new Tone.ToneAudioBuffer().load(url)),
    Promise.reject(new Error("start")),
  );
}

export function createBed(name: BedName, destination: Tone.InputNode): Bed {
  const tuning = BED_TUNING[name];
  const level = new Tone.Gain(0).connect(destination);
  const drift = new Tone.Gain(1).connect(level);
  const driftLfo = new Tone.LFO({ frequency: 0.02 + Math.random() * 0.03, min: 0.78, max: 1 }).connect(drift.gain);
  const cut = new Tone.Filter({ type: "lowpass", frequency: tuning.cut, rolloff: -12 }).connect(drift);
  let player: Tone.Player | null = null;
  let status: BedStatus = "idle";
  let wanted = 0;
  let running = false;
  let nextStart = 0;
  let timer: ReturnType<typeof setInterval> | null = null;
  const listeners = new Set<(s: BedStatus) => void>();
  const setStatus = (s: BedStatus) => {
    status = s;
    listeners.forEach((l) => l(s));
  };

  const ensureLoaded = () => {
    if (status !== "idle") return;
    setStatus("loading");
    loadFirst(preferredUrl(name))
      .then((buffer) => {
        player = new Tone.Player({ url: buffer, fadeIn: XFADE, fadeOut: XFADE }).connect(cut);
        setStatus("ready");
        if (running) schedule();
      })
      .catch(() => setStatus("missing"));
  };

  /** Keep segments queued a few seconds ahead of the audio clock. */
  const schedule = () => {
    if (!player || timer) return;
    const ctx = Tone.getContext();
    nextStart = ctx.currentTime + 0.05;
    const tick = () => {
      if (!player) return;
      const dur = player.buffer.duration;
      const seg = Math.min(SEGMENT, Math.max(4, dur - XFADE));
      while (nextStart < ctx.currentTime + 3) {
        const maxOffset = Math.max(0, dur - seg - XFADE);
        player.start(nextStart, Math.random() * maxOffset, seg + XFADE);
        nextStart += seg;
      }
    };
    tick();
    timer = setInterval(tick, 500);
  };

  return {
    setLevel(l) {
      // A level that isn't a number (not written yet) is silence, never NaN for the audio graph.
      wanted = Number.isFinite(l) ? Math.min(1, Math.max(0, l)) : 0;
      // Squared so the low end of the slider is usable.
      level.gain.rampTo(wanted * wanted * tuning.max, 0.8);
      if (wanted > 0) ensureLoaded();
    },
    start() {
      running = true;
      if (driftLfo.state !== "started") driftLfo.start();
      if (wanted > 0) ensureLoaded();
      if (status === "ready") schedule();
    },
    stop() {
      running = false;
      if (timer) clearInterval(timer);
      timer = null;
      player?.stop();
    },
    status: () => status,
    onStatus: (cb) => void listeners.add(cb),
    dispose() {
      if (timer) clearInterval(timer);
      player?.dispose();
      [cut, drift, driftLfo, level].forEach((n) => n.dispose());
      listeners.clear();
    },
  };
}
