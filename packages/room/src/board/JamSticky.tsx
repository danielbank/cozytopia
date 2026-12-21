"use client";

/**
 * The Jam sticky: the Station's keys drawn as a piano, with every control
 * showing, played from the computer keyboard or by tapping the keys.
 *
 * Focus is the switch. Clicking or tapping the keys (or Tab) focuses the
 * piano and starts the Jam, warming the audio in that gesture; a ring shows
 * it's listening. Esc or clicking away ends it, and the Lead comes back. Keys
 * only go to the focused piano, so typing in another Sticky or the request
 * slip never plays notes, and a Jam key never reaches the Room's Space / N / C
 * or the sticky's own Backspace / Enter / arrows.
 *
 * On a phone the sticky stays small on the Board, and a tap opens the keys in
 * a full-width dock along the bottom, with Done to close it.
 *
 * One Jam at a time, so its state is one store, shared by the sticky and the
 * dock. How it sounds lives on the sticky's record, so it stays between visits
 * and travels in Snapshots and Room links.
 */

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type PointerEvent as RPointerEvent,
} from "react";
import { createPortal } from "react-dom";
import { createStore } from "zustand/vanilla";
import { useStore } from "zustand";
import { jamLights, keyToMidi, type JamLight } from "@cozytopia/music/jam-keys";
import type { EngineState } from "@cozytopia/music/engine";
import { getEngine, startAudio } from "../audio";
import { useBand } from "../RadioPanel";
import { JAM_DEFAULTS, jamKey, keysDrawn, onlyJam, stepJam, type JamControl, type JamSound } from "./jam";
import { boardStore, useBoard } from "./store";

// --- The Jam: one at a time ---------------------------------------------------

type Phase = "off" | "warming" | "on";
interface JamSession {
  phase: Phase;
  /** Layout key → when it was struck, for the flash. */
  down: Record<string, number>;
  /** The phone's dock is open. */
  dock: boolean;
}

const jam = createStore<JamSession>(() => ({ phase: "off", down: {}, dock: false }));
const useJam = <T,>(pick: (s: JamSession) => T) => useStore(jam, pick);

/** How the Board's Jam sticky sounds now. */
const soundNow = (): JamSound => onlyJam(boardStore.getState().stickies)?.jam ?? JAM_DEFAULTS;
const useSound = (): JamSound => useBoard((s) => onlyJam(s.stickies)?.jam) ?? JAM_DEFAULTS;

const engineSettings = ({ voice, pedal, wobble, level }: JamSound) => ({ voice, pedal, wobble, level });

/**
 * Start the Jam. Call it in the gesture that opens it: a touch can't unlock
 * audio on the press that plays a note, so the audio warms here, and the Jam
 * waits for the voice's samples (notes before them are dropped).
 */
function startJam(): void {
  if (jam.getState().phase !== "off") return;
  jam.setState({ phase: "warming" });
  // iOS: without this the silent switch mutes Web Audio.
  const nav = navigator as Navigator & { audioSession?: { type: string } };
  if (nav.audioSession) nav.audioSession.type = "playback";
  startAudio()
    .then(async (e) => {
      if (jam.getState().phase === "off") return;
      e.jam(true);
      e.jamSet(engineSettings(soundNow()));
      const t0 = performance.now();
      while (!e.jamReady() && performance.now() - t0 < 4000) await new Promise((r) => setTimeout(r, 50));
      if (jam.getState().phase === "warming") jam.setState({ phase: "on" });
    })
    .catch(() => jam.setState({ phase: "off" }));
}

function stopJam(): void {
  if (jam.getState().phase !== "off") getEngine()?.jam(false);
  jam.setState({ phase: "off", down: {}, dock: false });
}

/** Play first, draw after. */
function playKey(key: string, shift: boolean): void {
  const e = getEngine();
  if (jam.getState().phase === "off") startJam();
  if (e) {
    const midi = keyToMidi(key, shift, e.getState().keyPc, soundNow().octave);
    if (midi !== null) e.jamPlay([midi]);
  }
  const at = performance.now();
  jam.setState((s) => ({ down: { ...s.down, [key]: at } }));
  setTimeout(() => {
    if (jam.getState().down[key] !== at) return;
    const rest = { ...jam.getState().down };
    delete rest[key];
    jam.setState({ down: rest });
  }, 220);
}

/** Written on the sticky; the engine follows (see `useEngineFollows`). */
function setSound(sound: JamSound): void {
  const there = onlyJam(boardStore.getState().stickies);
  if (!there) return;
  // Not an edit of what the sticky says: a recorded scene's Jam stays temporary.
  boardStore.setState((b) => ({ stickies: b.stickies.map((x) => (x.id === there.id ? { ...x, jam: sound } : x)) }));
}
const control = (c: JamControl) => setSound(stepJam(soundNow(), c));

/** The engine plays the sticky's sound, however it changed (a control, Undo, a link landing). */
function useEngineFollows(): void {
  const sound = useSound();
  const phase = useJam((s) => s.phase);
  useEffect(() => {
    if (phase === "on") getEngine()?.jamSet(engineSettings(sound));
  }, [sound, phase]);
}

/** A key press for the Jam. Takes it from everything else when it's the Jam's. */
function onJamKey(e: React.KeyboardEvent): void {
  const what = jamKey(e.nativeEvent);
  if (!what) return;
  e.preventDefault(); // Space scrolls or presses a button; ' and / open Firefox's Quick Find
  e.stopPropagation(); // the Room's Space / N / C and the sticky's own keys don't see it
  if ("note" in what) playKey(what.note, what.shift);
  else if ("control" in what) control(what.control);
}

// --- Drawing ------------------------------------------------------------------

const NAMES = ["C", "D♭", "D", "E♭", "E", "F", "G♭", "G", "A♭", "A", "B♭", "B"];
const mod12 = (n: number) => ((n % 12) + 12) % 12;

function useLights(band: EngineState | null): { light: (semis: number) => JamLight; name: (semis: number) => string } {
  const lights = band ? jamLights(band.keyPc, band.minor, band.chordTones) : null;
  return {
    light: (semis) => lights?.[mod12(semis)] ?? "scale",
    name: (semis) => NAMES[mod12((band?.keyPc ?? 0) + semis)]!,
  };
}

const usePhone = () =>
  useSyncExternalStore(
    (l) => {
      const m = window.matchMedia("(pointer: coarse)");
      m.addEventListener("change", l);
      return () => m.removeEventListener("change", l);
    },
    () => window.matchMedia("(pointer: coarse)").matches,
    () => false,
  );

/**
 * Each finger (pointerId) strikes the key under it on pointerdown, never on
 * click, and sliding onto another key strikes that one (a glissando).
 */
function useKeyPointers() {
  const over = useRef(new Map<number, string>());
  const strike = (el: Element | null, e: RPointerEvent) => {
    const k = el?.closest<HTMLElement>("[data-jam-key]");
    if (!k) return;
    const key = k.dataset.jamKey!;
    if (over.current.get(e.pointerId) === key) return;
    over.current.set(e.pointerId, key);
    playKey(key, e.shiftKey);
  };
  const end = (e: RPointerEvent) => void over.current.delete(e.pointerId);
  return {
    onPointerDown: (e: RPointerEvent) => {
      if (!(e.target as Element).closest("[data-jam-key]")) return;
      e.stopPropagation(); // a key, not a drag of the sticky
      (e.target as Element).releasePointerCapture?.(e.pointerId);
      strike(e.target as Element, e);
    },
    onPointerMove: (e: RPointerEvent) => {
      if (over.current.has(e.pointerId)) strike(document.elementFromPoint(e.clientX, e.clientY), e);
    },
    onPointerUp: end,
    onPointerCancel: end,
    onPointerLeave: end,
  };
}

function Piano({ band, playable = true }: { band: EngineState | null; playable?: boolean }) {
  const ptr = useKeyPointers();
  const down = useJam((s) => s.down);
  const { light, name } = useLights(band);
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(1000);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(e!.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const { white, black } = keysDrawn(width);
  const w = 100 / white.length;
  return (
    <div ref={box} className="jam-piano" aria-hidden {...(playable ? ptr : {})} style={{ "--w": `${w}%` } as CSSProperties}>
      {white.map(([k, s]) => (
        <div key={k} data-jam-key={k} className={`jam-white is-${light(s)} ${down[k] ? "is-down" : ""}`}>
          <span className="jam-name">{name(s)}</span>
          <kbd>{k}</kbd>
        </div>
      ))}
      {black.map(([k, s, left]) => (
        <div
          key={k}
          data-jam-key={k}
          className={`jam-black is-${light(s)} ${down[k] ? "is-down" : ""}`}
          style={{ left: `calc(${(left + 1) * w}% - ${w * 0.3}%)`, width: `${w * 0.6}%` }}
        >
          <kbd>{k}</kbd>
        </div>
      ))}
    </div>
  );
}

const stop = (e: { stopPropagation(): void }) => e.stopPropagation();

function Controls({ keysShown = true }: { keysShown?: boolean }) {
  const s = useSound();
  const kbd = (k: string) => (keysShown ? <kbd>{k}</kbd> : null);
  return (
    <div className="jam-controls" onPointerDown={stop}>
      <button type="button" onClick={() => control("voice")} aria-label={`Voice: ${s.voice}. Next voice`}>
        {s.voice}
        {kbd("z")}
      </button>
      <button type="button" aria-pressed={s.pedal} onClick={() => control("pedal")}>
        pedal{kbd("␣")}
      </button>
      <button type="button" aria-pressed={s.wobble} onClick={() => control("wobble")}>
        wobble{kbd("x")}
      </button>
      <span className="jam-oct">
        <button type="button" onClick={() => control("octave-down")} aria-label="Octave down">
          −
        </button>
        oct {s.octave > 0 ? `+${s.octave}` : s.octave}
        <button type="button" onClick={() => control("octave-up")} aria-label="Octave up">
          +
        </button>
      </span>
      <LevelSlider level={s.level} />
    </div>
  );
}

/**
 * While it's dragged the level is heard straight away but kept here; the
 * sticky gets it once, on the input's own `change` (a release, or a key step),
 * so a drag isn't dozens of Board writes and saves.
 */
function LevelSlider({ level }: { level: number }) {
  const ref = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<number | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const commit = () => {
      setSound({ ...soundNow(), level: Number(el.value) });
      setDraft(null);
    };
    el.addEventListener("change", commit);
    return () => el.removeEventListener("change", commit);
  }, []);
  const hear = (v: number) => {
    setDraft(v);
    if (jam.getState().phase === "on") getEngine()?.jamSet(engineSettings({ ...soundNow(), level: v }));
  };
  return (
    <input
      ref={ref}
      type="range"
      min={0}
      max={1}
      step={0.05}
      value={draft ?? level}
      aria-label="Jam level"
      onChange={(e) => hear(Number(e.target.value))}
    />
  );
}

function BandLine({ band }: { band: EngineState | null }) {
  const phase = useJam((s) => s.phase);
  const key = band ? `${NAMES[band.keyPc]} ${band.minor ? "minor" : "major"}` : "—";
  const why = !band ? "the band hasn't started" : band.paused ? "band paused: it's just you" : null;
  return (
    <div className="jam-band">
      <b>{key}</b> · <span className="jam-chord">{band?.chord ?? "…"}</span>
      {why ? <em> · {why}</em> : null}
      {phase === "warming" ? <em> · warming up…</em> : null}
    </div>
  );
}

/** The piano and its controls, listening while focus is inside. */
function Listener({ band, keysShown, autoFocus = false }: { band: EngineState | null; keysShown: boolean; autoFocus?: boolean }) {
  const phase = useJam((s) => s.phase);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (autoFocus) ref.current?.focus({ preventScroll: true });
  }, [autoFocus]);
  return (
    <div
      ref={ref}
      className={`jam-listen ${phase !== "off" ? "is-listening" : ""}`}
      tabIndex={0}
      role="group"
      aria-label="Jam: play from the keyboard while this has focus"
      onFocus={startJam}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null) && !autoFocus) stopJam();
      }}
      onPointerDownCapture={(e) => {
        if (!(e.target as Element).closest("button, input")) e.currentTarget.focus({ preventScroll: true });
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          if (autoFocus) return stopJam();
          // Back to the sticky itself, so the keyboard keeps its place (the blur ends the Jam).
          const sticky = e.currentTarget.closest<HTMLElement>(".board-sticky");
          if (sticky) sticky.focus();
          else e.currentTarget.blur();
          return;
        }
        onJamKey(e);
      }}
    >
      <Piano band={band} />
      <Controls keysShown={keysShown} />
    </div>
  );
}

const noSubscribe = () => () => {};
/** The page's body to portal into; none while rendering on the server. */
const useBody = () =>
  useSyncExternalStore(
    noSubscribe,
    () => document.body,
    () => null,
  );

/**
 * The phone's keys, docked along the bottom. A non-modal dialog: the Board
 * stays usable behind it, and Done or Esc closes it. Portalled to the body,
 * since a rotated sticky would carry a `position: fixed` dock with it.
 */
function Dock({ band }: { band: EngineState | null }) {
  const body = useBody();
  const ref = useRef<HTMLDialogElement>(null);
  // Before paint, and before the Listener's effect focuses the keys inside.
  useLayoutEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.show();
  }, [body]);
  if (!body) return null;
  return createPortal(
    // A portal's events still bubble through the sticky: keep them here (no drag, no rotating).
    <dialog ref={ref} className="jam-dock" data-keep-clear aria-label="Jam" onPointerDown={stop} onDoubleClick={stop} onWheel={stop}>
      <div className="jam-dock-bar">
        <BandLine band={band} />
        <button type="button" onClick={stopJam}>
          Done
        </button>
      </div>
      <Listener band={band} keysShown={false} autoFocus />
    </dialog>,
    body,
  );
}

/** Whether this build plays a Jam: the site does; the Embedded Room (its build defines COZY_EMBED) points to the site. */
export const JAM_PLAYS = process.env.COZY_EMBED !== "1";

/** The Embedded Room's Jam sticky: no keys and no Jam, as a chat host's keyboard and focus rules aren't ours. */
export function JamElsewhere() {
  return (
    <div className="jam-sticky jam-elsewhere">
      <p className="jam-elsewhere-title">🎹 Jam</p>
      <p className="jam-hint">Open this room on cozytopia.app to play</p>
    </div>
  );
}

/** How far a touch may move and still be a tap that opens the dock, not a drag of the sticky. */
const TAP_SLOP = 10;

export function JamFace() {
  const band = useBand();
  const phone = usePhone();
  const phase = useJam((s) => s.phase);
  const dock = useJam((s) => s.dock);
  const from = useRef<{ x: number; y: number } | null>(null);
  useEngineFollows();
  // The sticky going (deleted, or ✎ for its paper) ends a Jam it started.
  useEffect(() => stopJam, []);

  if (phone) {
    return (
      <div className="jam-sticky is-phone">
        <BandLine band={band} />
        <Piano band={band} playable={false} />
        {/* A real button, stretched over the whole sticky: a tap anywhere opens the dock, and so do Enter and Space. */}
        <button
          type="button"
          className="jam-hint jam-open"
          onPointerDown={(e) => (from.current = { x: e.clientX, y: e.clientY })}
          onClick={(e) => {
            const f = from.current;
            // A drag of the sticky isn't a tap. A key press has no pointer (detail is 0), so it always opens.
            if (e.detail > 0 && f && Math.hypot(e.clientX - f.x, e.clientY - f.y) > TAP_SLOP) return;
            startJam(); // in the tap, so the audio unlocks
            jam.setState({ dock: true });
          }}
        >
          {dock ? "Playing in the keys below" : "Tap to play"}
        </button>
        {/* Beside the button, not in it: the dock's own taps don't reach the button and reopen it. */}
        {dock ? <Dock band={band} /> : null}
      </div>
    );
  }
  return (
    <div className="jam-sticky">
      <BandLine band={band} />
      <Listener band={band} keysShown />
      <div className="jam-hint">{phase !== "off" ? "Listening · Esc or click away to stop" : "Click the keys to play"}</div>
    </div>
  );
}

export const JAM_CSS = `
.jam-sticky { display: flex; flex-direction: column; gap: 6px; height: 100%; font-size: 12px; }
.jam-sticky kbd, .jam-dock kbd { font: 600 9px/1 ui-monospace, monospace; opacity: .7; }
.jam-band { font-size: 11px; }
.jam-band em { opacity: .65; }
.jam-chord { font-weight: 700; }
.jam-hint { font-size: 10.5px; opacity: .7; }
.jam-elsewhere { justify-content: center; align-items: center; text-align: center; }
.jam-elsewhere-title { font-size: 20px; font-weight: 700; }
.jam-listen { display: flex; flex-direction: column; gap: 6px; outline: none; border-radius: 6px; padding: 3px; margin: -3px; }
.jam-listen.is-listening { box-shadow: 0 0 0 2px #e07a3f, 0 0 14px rgba(224,122,63,.5); }
.jam-sticky button, .jam-dock button { border-radius: 6px; padding: 2px 6px; background: rgba(255,255,255,.45); box-shadow: inset 0 0 0 1px rgba(0,0,0,.12); display: inline-flex; gap: 4px; align-items: center; }
.jam-sticky button[aria-pressed=true], .jam-dock button[aria-pressed=true] { background: rgba(58,45,87,.85); color: #fff; }
.jam-piano { position: relative; display: flex; height: 96px; touch-action: none; user-select: none; -webkit-user-select: none; }
.jam-sticky.is-phone .jam-piano { pointer-events: none; }
.jam-sticky.is-phone { position: relative; }
.jam-sticky.is-phone .jam-open { all: unset; font-size: 10.5px; opacity: .7; }
.jam-sticky.is-phone .jam-open::after { content: ""; position: absolute; inset: 0; border-radius: 6px; }
.jam-sticky.is-phone .jam-open:focus-visible::after { box-shadow: 0 0 0 2px #e07a3f; }
.jam-white { flex: 1; margin-right: 2px; border-radius: 0 0 5px 5px; background: #fffdf6; color: #3a2d57; box-shadow: inset 0 -3px 0 rgba(0,0,0,.08), 0 0 0 1px rgba(0,0,0,.15);
  display: flex; flex-direction: column; justify-content: flex-end; align-items: center; padding-bottom: 4px; gap: 2px; }
.jam-black { position: absolute; top: 0; height: 58%; border-radius: 0 0 4px 4px; background: #3b3445; color: #eee;
  display: flex; align-items: flex-end; justify-content: center; padding-bottom: 3px; z-index: 1; }
.jam-name { font-size: 9px; }
.jam-white.is-out { background: #ece6d8; color: rgba(0,0,0,.4); }
.jam-white.is-chord { background: #ffe08a; font-weight: 700; }
.jam-black.is-out { background: #5d5666; color: #aaa; }
.jam-black.is-chord { background: #c58a1d; }
.jam-white.is-down, .jam-black.is-down { background: #e07a3f !important; color: #fff; transform: translateY(1px); }
.jam-controls { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; }
.jam-controls input[type=range] { width: 70px; accent-color: #3a2d57; }
.jam-oct { display: inline-flex; gap: 3px; align-items: center; }
.jam-dock { position: fixed; inset: auto 0 0 0; z-index: 60; width: auto; max-width: none; margin: 0; border: 0; background: #e1d6f3; color: #3a2d57; font-size: 12px;
  padding: 10px 12px calc(env(safe-area-inset-bottom, 0px) + 12px); box-shadow: 0 -6px 24px rgba(0,0,0,.25); flex-direction: column; gap: 8px; }
.jam-dock[open] { display: flex; }
.jam-dock .jam-piano { height: 150px; }
.jam-dock .jam-controls button { padding: 6px 10px; }
.jam-dock-bar { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
.jam-dock-bar button { padding: 4px 12px; }
`;
