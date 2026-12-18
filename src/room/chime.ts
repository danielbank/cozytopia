/**
 * A soft bell for a finished timer (and a single quieter note for its heads-up), over the music. Works whether or
 * not the band has started; if the browser hasn't allowed audio yet (no click
 * on the page since it loaded), it stays silent rather than failing.
 */

let busy = false;

/**
 * Keep the audio awake (if the band is paused, it would otherwise sleep) for
 * a chime that's coming, so it doesn't have to wake it at the last moment.
 * Returns the release.
 */
export function keepAwake(): () => void {
  let release: (() => void) | null = null;
  let done = false;
  void import("./audio").then((a) => {
    if (!done) release = a.getEngine()?.hold() ?? null;
  });
  return () => {
    done = true;
    release?.();
  };
}

/** One note, much quieter than the chime: the Timer's heads-up near the end. */
export function playNudge(): Promise<void> {
  return ring([["B5", 1.4, 0]], -24);
}

export function playChime(): Promise<void> {
  return ring(
    [
      ["E6", 1.2, 0],
      ["B5", 1.6, 0.28],
      ["E6", 1.8, 1.1],
    ],
    -14,
  );
}

/** Notes as [pitch, length s, offset s], at `volume` dB. */
async function ring(notes: [string, number, number][], volume: number): Promise<void> {
  if (busy || typeof window === "undefined") return;
  busy = true;
  let release = () => {};
  try {
    const Tone = await import("tone");
    // A paused band lets the audio context sleep: hold it awake while this rings.
    release = (await import("./audio")).getEngine()?.hold() ?? release;
    if (Tone.getContext().state !== "running") {
      await Promise.race([Tone.start(), new Promise((r) => setTimeout(r, 300))]);
      if (Tone.getContext().state !== "running") return release();
    }
    const bell = new Tone.PolySynth(Tone.Synth, {
      oscillator: { type: "sine" },
      envelope: { attack: 0.005, decay: 1.4, sustain: 0, release: 1.2 },
      volume,
    }).toDestination();
    const now = Tone.now();
    for (const [note, len, at] of notes) bell.triggerAttackRelease(note, len, now + at);
    setTimeout(() => {
      bell.dispose();
      release();
    }, 4500);
  } catch {
    // No audio: the glow still says the time is up.
    release();
  } finally {
    setTimeout(() => (busy = false), 1500);
  }
}
