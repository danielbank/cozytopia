"use client";

/**
 * The Radio: the room's transport, fixed bottom-right. A strip with Pause/Play
 * and Next, and a readout of what the band plays (the Standard, the chord, the
 * Section and bar, and who's playing) with a line tracing the Song, and a ♥
 * that likes the playing Song. Clicking the readout opens a row of controls for
 * right now (volume, stay on this song, the band's moments, copy what's
 * playing, what's up next on the Setlist, and the Liked Songs); clicking the
 * lineup opens the players. How
 * the band *sounds* is shaped in Fine-tune, not here.
 *
 * In a room program it carries the model's suggestion chips; when a program
 * has no Radio, the page draws this same panel without chips. It renders into
 * <body> so an open row sits above the Board's stickies.
 */

import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import type { EngineState, PartName } from "@cozytopia/music/engine";
import type { BarChoice } from "@cozytopia/music/sections";
import { getEngine, setMasterVolume } from "./audio";
import { useVibe, vibeStore } from "./vibe";
import { PART_NAMES, effectiveSettings, type HandSettings } from "./vibeSettings";
import { PHONE, useMediaQuery } from "./media";
import { getStandard } from "@cozytopia/music/standards";
import { LEAD_VOICES, type LeadVoice } from "@cozytopia/music/instruments";
import { useStore } from "zustand";
import { setlist } from "./setlistBridge";
import { songId, type LikedSong } from "./liked";
import { isTyping } from "./keys";

const PART_LABEL: Record<PartName, string> = { keys: "keys", bass: "bass", drums: "drums", lead: "lead" };
const LEAD_LABEL: Record<LeadVoice, string> = { flute: "flute", vibes: "vibraphone", harp: "harp" };
const MOMENT_LABEL = { solo: "Take a solo", "keys-only": "Just the keys", end: "End gently" } as const;

/** The band's state, live; null until the engine exists. */
export function useBand(): EngineState | null {
  const [state, setState] = useState<EngineState | null>(null);
  useEffect(() => {
    let off: (() => void) | undefined;
    const attach = () => {
      const e = getEngine();
      if (!e) return false;
      setState({ ...e.getState() });
      off = e.subscribe((s) => setState({ ...s }));
      return true;
    };
    if (attach()) return () => off?.();
    const poll = setInterval(() => attach() && clearInterval(poll), 300);
    return () => {
      clearInterval(poll);
      off?.();
    };
  }, []);
  return state;
}

const setHand = (patch: HandSettings) => vibeStore.getState().setHand(patch);

/** The strip's one width, whatever it holds (it never grows or shrinks with its contents). */
const STRIP_W = 416;

/** The narrowest the Radio gets beside the request slip before it moves above it. */
const MIN_BESIDE = 300;
const GAP = 16;

/**
 * Where the Radio docks: bottom-right beside the request slip when there's
 * room, or stacked above the slip on narrow screens, so it never covers it.
 */
function useDock(): { bottom: number; right: number; maxWidth: number } {
  const [dock, setDock] = useState({ bottom: GAP, right: GAP, maxWidth: 560 });
  useEffect(() => {
    let slip: Element | null = null;
    const measure = () => {
      const vw = window.innerWidth;
      // In development, OpenUI's devtools button sits in the bottom-right corner: keep clear of it.
      const right = process.env.NODE_ENV !== "production" && document.querySelector("[data-openui-devtools-root]") ? GAP + 48 : GAP;
      const r = slip?.getBoundingClientRect();
      const beside = r && r.width > 0 ? vw - r.right - GAP - right : vw - GAP - right;
      setDock(
        !r || r.width === 0 || beside >= MIN_BESIDE
          ? { bottom: GAP, right, maxWidth: Math.min(560, beside) }
          : { bottom: window.innerHeight - r.top + 8, right, maxWidth: vw - GAP - right },
      );
    };
    const ro = new ResizeObserver(measure);
    const find = () => {
      const next = document.querySelector(".request-slip");
      if (next === slip) return;
      if (slip) ro.unobserve(slip);
      slip = next;
      if (slip) ro.observe(slip);
      measure();
    };
    find();
    // The slip mounts with the room, and can turn over or grow.
    const poll = setInterval(find, 1000);
    window.addEventListener("resize", measure);
    return () => {
      clearInterval(poll);
      ro.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);
  return dock;
}

type Row = "controls" | "players" | "changes" | "liked" | null;
type Toggle = (r: Exclude<Row, null>, el: HTMLButtonElement) => void;

/** Something asked of the band that waits for a musical boundary, shown until it happens. */
type Queued = "solo" | "keys-only" | "end" | "next";
const QUEUED_LABEL: Record<Queued, string> = {
  solo: "solo coming up",
  "keys-only": "just the keys from the next bar",
  end: "ending from the next bar",
  next: "next song in a moment",
};
/** Give up waiting after this long (moments start on the next bar; a solo asked in the Intro waits for the A). */
const QUEUE_TIMEOUT_MS = 20000;
const SOLO_TIMEOUT_MS = 30000;

/** The lineup's name, with a one-player band called that rather than "solo" (a moment is a solo). */
const lineupWord = (l: EngineState["lineup"]) => (l === "solo" ? "one player" : l);
const LINEUPS = ["silence", "one player", "duet", "trio", "quartet"] as const;

/** A chord for reading: chords in one bar are joined by a space, not the "·" that separates fields. */
const readChord = (c: string) => c.replaceAll(" · ", " ");

/** Taps on touch screens get 44px, without making the strip bigger for a mouse. */
const TOUCH = "pointer-coarse:min-h-11";
/** The chord, whereabouts and line-up links under the title: a full 44px row on touch, their text centred by its line height (so it still truncates). */
const LINE_TOUCH = "pointer-coarse:my-0 pointer-coarse:py-0 pointer-coarse:leading-[44px]";

type QueuedAsk = { what: Queued; song: string; at: number };

/** Whether the band has done what was queued (or the song has moved on, so it never will). */
const queueDone = (q: QueuedAsk, band: EngineState) =>
  (q.what === "solo" && band.moment === "solo") ||
  (q.what === "keys-only" && band.moment === "keys-only") ||
  ((q.what === "end" || q.what === "next") && (band.phase === "ending" || band.standard.id !== q.song));

/** What's been asked of the band and is still waiting for a boundary, and how to ask. */
function useQueue(band: EngineState | null) {
  const [queued, setQueued] = useState<QueuedAsk | null>(null);
  const queue = useCallback((what: Queued) => band && setQueued({ what, song: band.standard.id, at: Date.now() }), [band]);

  // A queued request is done once the band does it (or the song moves on)...
  if (queued && band && queueDone(queued, band)) setQueued(null);
  // ...or once it's been too long to still be waiting for it.
  useEffect(() => {
    if (!queued) return;
    const t = setTimeout(() => setQueued((q) => (q === queued ? null : q)), queued.what === "solo" ? SOLO_TIMEOUT_MS : QUEUE_TIMEOUT_MS);
    return () => clearTimeout(t);
  }, [queued]);

  return { queued, queue };
}

export function RadioPanel({ children }: { children?: ReactNode }) {
  const band = useBand();
  const [row, setRow] = useState<Row>(null);
  const { queued, queue } = useQueue(band);
  const root = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  /** The open row's own Esc: the Changes row clears a picked bar before the row closes. */
  const dock = useDock();
  const playing = !!band && band.liveParts.length > 0;
  // Phones: a full-width bar on the bottom edge. Its height goes on the root as
  // --radio-h, so the slip, Fine-tune and notices sit just above it.
  const phone = useMediaQuery(PHONE);
  const shown = playing || !!children;
  useBarHeight(root, phone && shown, row !== null);

  const close = useCallback(() => {
    setRow(null);
    // The opener can be gone (the chord button while paused): fall back to the title.
    const back = opener.current?.isConnected ? opener.current : root.current?.querySelector<HTMLButtonElement>("[data-radio-title]");
    back?.focus();
  }, []);
  const toggle: Toggle = useCallback((which, el) => {
    opener.current = el;
    setRow((r) => (r === which ? null : which));
  }, []);

  // Esc or a click elsewhere closes the open row.
  useEffect(() => {
    if (!row) return;
    const key = (e: KeyboardEvent) => {
      // A menu inside the row closes first.
      if (e.key !== "Escape" || e.defaultPrevented) return;
      close();
    };
    const down = (e: PointerEvent) => root.current && !root.current.contains(e.target as Node) && setRow(null);
    window.addEventListener("keydown", key);
    window.addEventListener("pointerdown", down);
    return () => {
      window.removeEventListener("keydown", key);
      window.removeEventListener("pointerdown", down);
    };
  }, [row, close]);

  useBandShortcuts(playing, root, toggle, queue);

  // The chips stay usable even while the band is silent.
  if (!shown || typeof document === "undefined") return null;

  return createPortal(
    <div
      ref={root}
      data-keep-clear
      data-radio
      className={`pointer-events-auto fixed z-[45] flex flex-col gap-1.5 ${phone ? "inset-x-0 bottom-0 items-stretch" : "items-end"}`}
      style={phone ? undefined : { bottom: dock.bottom, right: dock.right, maxWidth: dock.maxWidth }}
    >
      {/* On a phone an open row has the screen: its chips wait until it closes. */}
      {children && !(phone && row) ? <RadioChips phone={phone}>{children}</RadioChips> : null}
      {playing ? (
        <Strip
          band={band}
          row={row}
          toggle={toggle}
          queued={queued?.what ?? null}
          queue={queue}
          width={phone ? "100%" : Math.min(STRIP_W, dock.maxWidth)}
          phone={phone}
        />
      ) : null}
    </div>,
    document.body,
  );
}

/** The room's suggestion chips, above the strip. A phone keeps them to one row that scrolls sideways. */
function RadioChips({ phone, children }: { phone: boolean; children: ReactNode }) {
  return (
    <div
      data-radio-chips
      className={
        phone ? "flex gap-1.5 overflow-x-auto overscroll-x-contain px-3 [scrollbar-width:none]" : "flex flex-wrap justify-end gap-1.5"
      }
      role="group"
      aria-label="Suggestions for this room"
    >
      {children}
    </div>
  );
}

/**
 * Phones: a full-width bar on the bottom edge. While `on`, its height goes on the root as
 * --radio-h, so the slip, Fine-tune and notices sit just above it. An open row lies over the
 * slip like a sheet, so while `rowOpen` the closed height is kept.
 */
function useBarHeight(root: RefObject<HTMLDivElement | null>, on: boolean, rowOpen: boolean) {
  const rowOpenRef = useRef(false);
  useLayoutEffect(() => {
    rowOpenRef.current = rowOpen;
  }, [rowOpen]);
  useEffect(() => {
    const el = root.current;
    const rootStyle = document.documentElement.style;
    if (!on || !el) {
      rootStyle.removeProperty("--radio-h");
      return;
    }
    const measure = () => {
      if (!rowOpenRef.current) rootStyle.setProperty("--radio-h", `${Math.ceil(el.getBoundingClientRect().height)}px`);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => {
      ro.disconnect();
      rootStyle.removeProperty("--radio-h");
    };
  }, [root, on]);
}

/** Shortcuts while the band plays, when nothing else has focus or the radio does: Space pauses or plays, N moves to the next song, C shows the changes. */
function useBandShortcuts(playing: boolean, root: RefObject<HTMLDivElement | null>, toggle: Toggle, queue: (q: Queued) => void) {
  // N's "next song" shows as queued; it reads the band as it is when the key is pressed.
  const queueNext = useEffectEvent(() => queue("next"));
  useEffect(() => {
    if (!playing) return;
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat || e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target)) return;
      // Only when nothing else has focus, or the radio itself does: a focused sticky, menu or slider keeps its own keys.
      const target = e.target as HTMLElement | null;
      const inRadio = !!target && !!root.current?.contains(target);
      if (target && target !== document.body && target !== document.documentElement && !inRadio) return;
      const onButton = target?.closest?.("button, a, [role=button]");
      const engine = getEngine();
      if (!engine) return;
      if (e.key === " " && !onButton) {
        e.preventDefault();
        if (engine.getState().paused) engine.resume();
        else engine.pause();
      } else if (e.key.toLowerCase() === "n" && engine.getState().phase === "tune") {
        engine.next();
        queueNext();
      } else if (e.key.toLowerCase() === "c") {
        const chord = root.current?.querySelector<HTMLButtonElement>("[data-radio-chord]");
        if (chord) toggle("changes", chord);
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [playing, root, toggle]);
}

/** A square transport key (Pause/Play, Next). */
const KEY = `grid h-12 w-12 ${TOUCH} place-items-center text-amber-100 transition hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-amber-300 aria-disabled:opacity-40`;

/**
 * The strip. The header (keys and readout) stays put at the bottom; the open
 * row sits above it, so opening, switching or closing a row never moves the
 * buttons you're using. In the DOM the header comes first, so Tab still runs
 * keys, readout, then the row.
 */
function Strip({
  band,
  row,
  toggle,
  queued,
  queue,
  width,
  phone,
}: {
  band: EngineState;
  row: Row;
  toggle: Toggle;
  queued: Queued | null;
  queue: (q: Queued) => void;
  width: number | string;
  /** A full-width bar on the bottom edge: square bottom corners, clear of the home indicator. */
  phone: boolean;
}) {
  const progress = band.songBars ? band.songBar / band.songBars : 0;

  return (
    <div
      data-band
      style={{ width, paddingBottom: phone ? "env(safe-area-inset-bottom, 0px)" : undefined }}
      className={`flex flex-col-reverse overflow-hidden ${phone ? "rounded-t-xl" : "rounded-xl"} bg-stone-900/85 text-xs text-amber-100/90 shadow-lg backdrop-blur phone:bg-stone-900/95 phone:backdrop-blur-none`}
    >
      <div className="flex items-stretch">
        <TransportKeys band={band} queue={queue} />
        <div className="relative flex min-w-0 flex-1 flex-col justify-center px-3 py-1.5 pointer-coarse:pb-0 pointer-coarse:pt-1">
          <div className="flex min-w-0 items-baseline gap-2">
            <button
              type="button"
              data-radio-title
              aria-expanded={row === "controls"}
              aria-label={`${band.title ? `${band.title}, on` : "On"} the changes of ${band.standard.title}. Band controls`}
              onClick={(e) => toggle("controls", e.currentTarget)}
              className="min-w-0 truncate text-left text-sm font-semibold text-amber-50 after:absolute after:inset-0 after:content-[''] focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-amber-300"
            >
              {band.title ?? band.standard.title}
              {band.title ? <span className="font-normal text-amber-100/75"> · {band.standard.title}</span> : null}
            </button>
            <span aria-live="polite" className="ml-auto shrink-0 text-[12px] italic text-amber-300">
              {queued ? QUEUED_LABEL[queued] : ""}
            </span>
          </div>
          <div className="relative flex min-w-0 items-center gap-1 font-mono text-xs tabular-nums text-amber-100/75 pointer-coarse:min-h-11">
            <ChordButton band={band} open={row === "changes"} toggle={toggle} />
            <span aria-hidden>·</span>
            <button
              type="button"
              aria-expanded={row === "changes"}
              aria-label={`${whereaboutsText(band)}. ${row === "changes" ? "Hide" : "Show"} where the band is in the song`}
              onClick={(e) => toggle("changes", e.currentTarget)}
              className={`relative z-10 -my-[5px] shrink-0 whitespace-pre rounded px-0.5 py-[5px] text-left underline pointer-coarse:min-w-11 decoration-amber-100/40 underline-offset-2 hover:text-amber-50 ${LINE_TOUCH} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300`}
            >
              <Whereabouts band={band} />
            </button>
            <span aria-hidden className="ml-auto">
              ·
            </span>
            <LineupButton band={band} open={row === "players"} toggle={toggle} />
          </div>
          <span
            aria-hidden
            className="absolute bottom-0 left-0 h-0.5 bg-amber-300/70 transition-[width] duration-500"
            style={{ width: `${progress * 100}%` }}
          />
        </div>
        <LikeKey band={band} />
      </div>
      <OpenRow row={row} band={band} queued={queued} queue={queue} toggle={toggle} />
    </div>
  );
}

/** Pause/Play and Next. Next is off once the band is already moving on (ending, or on the Segue's bridge bar). */
function TransportKeys({ band, queue }: { band: EngineState; queue: (q: Queued) => void }) {
  const movingOn = band.phase !== "tune";
  const verb = band.paused ? "Play" : "Pause";
  const next = useUpNext(band);
  return (
    <div className="flex shrink-0 border-r border-white/10">
      <button
        type="button"
        className={`${KEY} border-r border-white/10`}
        aria-label={verb}
        aria-keyshortcuts="Space"
        title={`${verb} (Space)`}
        onClick={() => (band.paused ? getEngine()?.resume() : getEngine()?.pause())}
      >
        {band.paused ? <PlayIcon /> : <PauseIcon />}
      </button>
      <button
        type="button"
        className={KEY}
        aria-label={next ? `Next song: ${next.title}` : "Next song"}
        aria-keyshortcuts="N"
        title={next ? `Next: ${next.title}, ${next.tempo} BPM (N)` : "Next song (N)"}
        aria-disabled={movingOn}
        onClick={() => {
          if (movingOn) return;
          getEngine()?.next();
          queue("next");
        }}
      >
        <NextIcon />
      </button>
    </div>
  );
}

/** The chord now sounding; opens the Changes. Dimmed while paused or ending. */
function ChordButton({ band, open, toggle }: { band: EngineState; open: boolean; toggle: Toggle }) {
  const chord = band.chord ? readChord(band.chord) : "";
  const quiet = band.paused || band.phase === "ending";
  return (
    <button
      type="button"
      data-radio-chord
      aria-expanded={open}
      aria-keyshortcuts="C"
      aria-label={`${chord ? `Now ${chord}. ` : ""}${open ? "Hide" : "Show"} the changes (C)`}
      onClick={(e) => toggle("changes", e.currentTarget)}
      className={`relative z-10 -my-[5px] w-[9ch] shrink-0 truncate rounded px-0.5 py-[5px] text-left underline underline-offset-2 ${LINE_TOUCH} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300 ${
        quiet ? "text-amber-100/75 decoration-amber-100/40" : "text-amber-300 decoration-amber-300/40 hover:text-amber-200"
      }`}
    >
      {chord || "changes"}
    </button>
  );
}

/** The whereabouts as plain words, for the button's label. */
const whereaboutsText = (band: EngineState) =>
  band.paused
    ? "Paused"
    : band.phase === "ending"
      ? "Ending"
      : band.phase === "segue"
        ? "Crossing to the next song"
        : `${band.sections[band.section]?.label ?? ""}, bar ${band.bar} of ${band.bars}${band.moment ? (band.moment === "solo" ? ", solo" : ", just the keys") : ""}`;

/** Where the band is: paused, ending, crossing to the next song, or the Section and bar it's on (and any moment). */
function Whereabouts({ band }: { band: EngineState }) {
  if (band.paused) return <span className="text-amber-300">paused</span>;
  if (band.phase === "ending") return <span className="text-amber-300">ending{band.upNext ? ` → ${band.upNext.title}` : ""}</span>;
  if (band.phase === "segue") return <span className="text-amber-300">→ {band.upNext?.title ?? "next song"}</span>;
  return (
    <>
      {band.sections[band.section]?.label ?? ""} {String(band.bar).padStart(String(band.bars).length, " ")}/{band.bars}
      {band.moment ? <span className="text-amber-300"> · {band.moment === "solo" ? "solo" : "keys"}</span> : null}
    </>
  );
}

/** Who's playing, and who will from the next bar if you've asked for a different lineup; opens the players. */
function LineupButton({ band, open, toggle }: { band: EngineState; open: boolean; toggle: Toggle }) {
  const hand = useVibe((s) => s.hand);
  const program = useVibe((s) => s.program);
  const wantParts = useMemo(() => effectiveSettings(program, hand).parts, [program, hand]);
  const wanted = PART_NAMES.filter((p) => wantParts[p]).length;
  const lineupNext = wanted !== band.liveParts.length ? LINEUPS[wanted] : null;
  const now = lineupWord(band.lineup);
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-label={`${now}: ${band.liveParts.map((p) => PART_LABEL[p]).join(", ")}${lineupNext ? `, ${lineupNext} from the next bar` : ""}. Choose who plays`}
      onClick={(e) => toggle("players", e.currentTarget)}
      className={`relative z-10 -my-[5px] min-w-0 truncate rounded px-0.5 py-[5px] underline decoration-amber-100/40 underline-offset-2 hover:text-amber-50 ${LINE_TOUCH} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300`}
    >
      {now}
      {lineupNext ? <span className="text-amber-300"> → {lineupNext}</span> : null}
    </button>
  );
}

/** Whichever row is open above the header. */
function OpenRow({
  row,
  band,
  queued,
  queue,
  toggle,
}: {
  row: Row;
  band: EngineState;
  queued: Queued | null;
  queue: (q: Queued) => void;
  toggle: Toggle;
}) {
  if (row === "controls") return <Controls band={band} queued={queued} queue={queue} toggle={toggle} />;
  if (row === "players") return <Players />;
  if (row === "changes") return <Changes band={band} />;
  if (row === "liked") return <Liked band={band} queue={queue} />;
  return null;
}

/** Right now: volume, stay on this song, the band's moments, copy what's playing. Always the same controls, so it never changes size. */
function Controls({
  band,
  queued,
  queue,
  toggle,
}: {
  band: EngineState;
  queued: Queued | null;
  queue: (q: Queued) => void;
  toggle: Toggle;
}) {
  return (
    <div role="group" aria-label="Band controls" className="flex flex-col gap-1 border-b border-white/10 px-3 py-2 text-xs">
      <div className="flex items-center gap-3">
        <label className={`flex min-h-7 ${TOUCH} items-center gap-1.5`}>
          <SpeakerIcon />
          <input
            aria-label="Volume"
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={band.volume}
            aria-valuetext={`${Math.round(band.volume * 100)}%`}
            onChange={(e) => setMasterVolume(Number(e.target.value))}
            className="w-24 accent-amber-300"
          />
        </label>
        <label className={`flex min-h-7 ${TOUCH} cursor-pointer items-center gap-1.5`}>
          <input type="checkbox" checked={band.stay} onChange={() => setHand({ stay: !band.stay })} className="h-4 w-4 accent-amber-300" />
          Stay on this song
        </label>
        <CopyPlaying />
      </div>
      <BandMoments band={band} queued={queued} queue={queue} />
      <UpNext band={band} toggle={toggle} />
    </div>
  );
}

/** Copies a description of what's playing, and says for two seconds whether it worked. */
function CopyPlaying() {
  const [copied, setCopied] = useState<"" | "ok" | "failed">("");
  const copy = async () => {
    const text = getEngine()?.describe();
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied("ok");
    } catch {
      setCopied("failed");
    }
    setTimeout(() => setCopied(""), 2000);
  };
  const said = COPY_SAID[copied];
  return (
    <button
      type="button"
      data-site-only
      aria-label={said.label}
      title="Copy what's playing"
      onClick={() => void copy()}
      className={`ml-auto flex min-h-7 min-w-7 ${TOUCH} pointer-coarse:min-w-11 items-center justify-center gap-1 rounded text-amber-100/75 hover:text-amber-100`}
    >
      <span aria-live="polite" className={copied === "failed" ? "text-amber-300" : undefined}>
        {said.shown}
      </span>
      <CopyIcon />
    </button>
  );
}

const COPY_SAID = {
  "": { label: "Copy what's playing", shown: "" },
  ok: { label: "Copied what's playing", shown: "Copied" },
  failed: { label: "Couldn't copy", shown: "Couldn't copy" },
} as const;

/** The band's moments: a solo, just the keys, or end gently. Each can be asked for only while the band is free to do it. */
function BandMoments({ band, queued, queue }: { band: EngineState; queued: Queued | null; queue: (q: Queued) => void }) {
  const hand = useVibe((s) => s.hand);
  const program = useVibe((s) => s.program);
  const v = useMemo(() => effectiveSettings(program, hand), [program, hand]);
  const busy = band.phase !== "tune" || band.moment !== null || queued !== null;
  const hasSoloist = band.liveParts.includes("lead") || band.liveParts.includes("keys");
  const moments = [
    { kind: "solo" as const, ok: !busy && band.soloSlot && hasSoloist, on: band.moment === "solo" || queued === "solo" },
    { kind: "keys-only" as const, ok: !busy && v.parts.keys, on: band.moment === "keys-only" || queued === "keys-only" },
    { kind: "end" as const, ok: band.phase === "tune" && queued === null, on: band.phase === "ending" || queued === "end" },
  ];
  return (
    <div role="group" aria-label="Band moments" className="flex items-center gap-3">
      {moments.map((m) => (
        <button
          key={m.kind}
          type="button"
          aria-disabled={!m.ok}
          aria-pressed={m.on}
          onClick={() => {
            if (!m.ok) return;
            getEngine()?.moment(m.kind);
            queue(m.kind);
          }}
          className={`min-h-7 ${TOUCH} underline underline-offset-2 ${
            m.on
              ? "font-semibold text-amber-300 no-underline"
              : m.ok
                ? "decoration-amber-300/50 hover:text-amber-50"
                : "cursor-default text-amber-100/75 no-underline opacity-60"
          }`}
        >
          {MOMENT_LABEL[m.kind]}
        </button>
      ))}
    </div>
  );
}

/** What plays next, and the way into the Liked Songs. */
function UpNext({ band, toggle }: { band: EngineState; toggle: Toggle }) {
  const next = useUpNext(band);
  const likedCount = useStore(setlist.view, (s) => s.liked.length);
  return (
    <div className="flex min-w-0 items-center gap-3">
      <span className="min-w-0 truncate text-amber-100/75">
        Up next:{" "}
        {next ? (
          <>
            <b className="font-semibold text-amber-50">{next.title}</b> · {next.tempo} BPM{next.liked ? " · ♥" : ""}
          </>
        ) : (
          "the band's own pick"
        )}
      </span>
      <button
        type="button"
        data-site-only
        onClick={(e) => toggle("liked", e.currentTarget)}
        className={`ml-auto min-h-7 ${TOUCH} shrink-0 underline decoration-amber-300/50 underline-offset-2 hover:text-amber-50`}
      >
        Liked songs ({likedCount})
      </button>
    </div>
  );
}

/** What plays next: the Song cued or already picked by the band (ending, or on the bridge bar), else the Setlist's. */
function useUpNext(band: EngineState): { title: string; tempo: number; liked: boolean } | null {
  const fromSetlist = useStore(setlist.view, (s) => s.upNext);
  if (band.upNext) return { title: band.upNext.title, tempo: band.upNext.tempo, liked: band.upNext.liked };
  return fromSetlist ? { title: fromSetlist.title, tempo: fromSetlist.tempo, liked: fromSetlist.liked } : null;
}

/** The ♥: likes the playing Song (its sheet, seed and Substitutions, so it plays again exactly), or un-likes it. */
function LikeKey({ band }: { band: EngineState }) {
  const id = songId(band.standard.id, band.seed);
  const liked = useStore(setlist.view, (s) => s.liked.some((l) => l.id === id));
  const name = band.title ?? band.standard.title;
  return (
    <button
      type="button"
      data-site-only
      className={`${KEY} shrink-0 border-l border-white/10 ${liked ? "text-amber-300" : ""}`}
      aria-pressed={liked}
      aria-label={liked ? `Liked: ${name}. Un-like` : `Like ${name}`}
      title={liked ? "Liked: it comes back now and then in rooms like this" : "Like this song"}
      onClick={() => {
        if (liked) setlist.unlike(id);
        else {
          const e = getEngine();
          if (e) setlist.like(e.playingSong());
        }
      }}
    >
      <HeartIcon filled={liked} />
    </button>
  );
}

/** The Liked Songs: each to play now or un-like. Newest first. */
function Liked({ band, queue }: { band: EngineState; queue: (q: Queued) => void }) {
  const liked = useStore(setlist.view, (s) => s.liked);
  const list = useMemo(() => [...liked].sort((a, b) => b.likedAt - a.likedAt), [liked]);
  const playingId = songId(band.standard.id, band.seed);
  const play = (l: LikedSong) => {
    getEngine()?.cueSong({ replay: l });
    queue("next");
  };
  return (
    <div role="group" aria-label="Liked songs" className="flex flex-col gap-1 border-b border-white/10 px-3 py-2 text-xs">
      {list.length === 0 ? (
        <p className="text-amber-100/75">
          No liked songs yet. Tap ♥ while a song plays; it comes back now and then in rooms like this one.
        </p>
      ) : (
        <ul className="flex max-h-40 flex-col gap-0.5 overflow-y-auto overscroll-contain">
          {list.map((l) => (
            <li key={l.id} className="flex min-w-0 items-center gap-2">
              <button
                type="button"
                aria-label={`Play ${l.sheet.title ?? "this song"} next`}
                disabled={l.id === playingId}
                onClick={() => play(l)}
                className={`grid h-7 w-7 ${TOUCH} pointer-coarse:w-11 shrink-0 place-items-center rounded text-amber-100 hover:bg-white/10 disabled:opacity-40`}
              >
                <PlayIcon />
              </button>
              <span className="min-w-0 flex-1 truncate">
                <b className="font-semibold text-amber-50">{l.sheet.title ?? getTitle(l)}</b>
                <span className="text-amber-100/75">
                  {" "}
                  · {getTitle(l)} · {Math.round(l.sheet.tempo)} BPM
                </span>
              </span>
              <button
                type="button"
                aria-label={`Un-like ${l.sheet.title ?? getTitle(l)}`}
                onClick={() => setlist.unlike(l.id)}
                className={`grid h-7 w-7 ${TOUCH} pointer-coarse:w-11 shrink-0 place-items-center rounded text-amber-300 hover:bg-white/10`}
              >
                <HeartIcon filled />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const getTitle = (l: LikedSong) => getStandard(l.sheet.standard)?.title ?? l.sheet.standard;

/** The grid is as tall as the Vamp: one row of four bars, or two. 28px a row, 44px on touch. */
const gridHeight = (bars: number) => (bars > 4 ? "h-14 pointer-coarse:h-22" : "h-7 pointer-coarse:h-11");

/** The pinning options under the grid, which a bar's button opens. */
const BAR_OPTIONS_ID = "radio-bar-options";

/** What each option of a bar is, after its chords. */
const CHOICE_LABEL: Record<BarChoice, string> = {
  written: "as written",
  pick: "band's pick",
  tritone: "tritone sub",
  two: "ii–V",
  backdoor: "backdoor",
  leadin: "lead-in",
};

/**
 * The playing Section's Vamp as the band plays it, four bars to a line like
 * a lead sheet, the bar being played lit, under a one-line Section plan with
 * the playing Section picked out. Bars the Hook plays over carry a dot; bars
 * the band reharmonized are dotted underneath; bars pinned have a solid line.
 * Each bar opens a menu of its options: picking one pins it for the rest of
 * the Song, heard the next time the band gets there.
 */
function Changes({ band }: { band: EngineState }) {
  const live = band.phase === "tune" && !band.paused;
  const current = band.phase === "tune" ? band.chartBar : -1;
  const count = band.chart.length;
  const section = band.sections[band.section];
  const inSong = band.phase === "tune";
  const [menu, setMenu] = useState<{ vamp: number; bar: number } | null>(null);
  // A Section on another Vamp: the menu was for bars no longer showing.
  if (menu && (menu.vamp !== band.chartVamp || menu.bar >= count)) setMenu(null);
  const open = menu && menu.vamp === band.chartVamp && menu.bar < count ? menu.bar : null;
  const bars = useRef<(HTMLButtonElement | null)[]>([]);
  const menuRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLOListElement>(null);

  const closeMenu = useCallback(
    (refocus: boolean) => {
      if (refocus && open !== null) bars.current[open]?.focus();
      setMenu(null);
    },
    [open],
  );

  // A click away from the menu (and the bars) closes it.
  const clickedAway = useEffectEvent(() => closeMenu(false));
  useEffect(() => {
    if (open === null) return;
    const down = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!menuRef.current?.contains(t) && !gridRef.current?.contains(t)) clickedAway();
    };
    window.addEventListener("pointerdown", down);
    return () => window.removeEventListener("pointerdown", down);
  }, [open]);

  // Opened: focus moves to the bar's current option.
  useEffect(() => {
    if (open === null) return;
    menuRef.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus();
  }, [open]);

  const pick = (bar: number, choice: BarChoice) => {
    const e = getEngine();
    e?.pin(band.chartVamp, bar, choice);
    // A Liked Song keeps the pins made after it was liked.
    if (e) setlist.relike(e.playingSong());
    closeMenu(true);
  };

  return (
    <div className="border-b border-white/10 px-3 py-2">
      <div className="mb-1 flex items-baseline justify-between gap-2 text-xs text-amber-100/75">
        <span className="truncate">
          The changes of <b className="text-amber-50">{band.standard.title}</b>, in {band.keyName}
        </span>
        <span className="shrink-0 tabular-nums">{band.phase === "tune" ? `${band.bpm} BPM` : band.phase}</span>
      </div>
      <ol aria-label="The song's sections" className="mb-1.5 flex flex-wrap items-baseline gap-x-1 font-mono text-xs text-amber-100/75">
        {band.sections.map((s, i) => {
          const on = inSong && i === band.section;
          return (
            <li
              key={s.start}
              aria-current={on ? "true" : undefined}
              aria-label={`${s.label}, ${s.bars} bars${on ? ", playing now" : ""}`}
              className="flex items-baseline gap-x-1"
            >
              {i > 0 ? <span aria-hidden>·</span> : null}
              <span className={on ? "font-semibold text-amber-300" : undefined}>{s.label}</span>
            </li>
          );
        })}
      </ol>
      <ol
        ref={gridRef}
        onKeyDown={(e) => {
          if (e.key !== "Escape" || open === null) return;
          e.preventDefault();
          e.stopPropagation();
          closeMenu(true);
        }}
        aria-label={`The vamp of the ${section?.label ?? ""} section, ${count} bars. Pick a bar to pin its chords.`}
        className={`grid auto-rows-[28px] grid-cols-4 content-start overflow-hidden rounded-md bg-black/25 font-mono text-xs select-none pointer-coarse:auto-rows-[44px] ${gridHeight(count)}`}
      >
        {band.chart.map((bar, i) => (
          <ChartBar
            key={bar.bar}
            bar={bar}
            index={i}
            on={i === current}
            live={live}
            open={open === i}
            buttonRef={(el) => {
              bars.current[i] = el;
            }}
            onOpen={() => setMenu((m) => (m && m.vamp === band.chartVamp && m.bar === i ? null : { vamp: band.chartVamp, bar: i }))}
          />
        ))}
      </ol>
      {open !== null ? (
        <BarMenu
          bar={band.chart[open]!}
          index={open}
          menuRef={menuRef}
          gridRef={gridRef}
          onPick={(c) => pick(open, c)}
          onClose={closeMenu}
        />
      ) : (
        <p className="mt-2 text-xs leading-snug text-amber-100/75">
          <span aria-hidden className="text-amber-300">
            •
          </span>{" "}
          the Hook plays here (no swaps).{" "}
          <span className="underline decoration-dotted decoration-amber-300/70 underline-offset-2">Dotted</span>: the band&apos;s swaps.{" "}
          <span className="underline decoration-amber-300 decoration-2 underline-offset-2">Solid</span>: your pins. Tap a bar to pin its
          chords.
        </p>
      )}
    </div>
  );
}

type ChartBarData = EngineState["chart"][number];

/** A bar's colours: lit while it plays (dimmer when paused), lighter while its options are open. */
const barLook = (on: boolean, live: boolean, open: boolean) => {
  if (on) return live ? "bg-amber-300 text-stone-900" : "bg-amber-300/40 text-amber-50";
  return open ? "bg-white/10 text-amber-50" : "text-amber-50/90 hover:bg-white/10";
};

/** Under a bar's chords: a solid line if pinned, dotted if the band reharmonized it (not while lit). */
const barMark = (bar: ChartBarData, on: boolean) => {
  if (bar.pinned) return `underline decoration-2 underline-offset-2 ${on ? "decoration-current" : "decoration-amber-300"}`;
  if (bar.reharmonized && !on) return "underline decoration-dotted decoration-amber-300/70 underline-offset-2";
  return undefined;
};

/** What a screen reader hears after a bar's chords: the Hook, and a pin or the band's swap. */
const barNote = (bar: ChartBarData) => {
  const hook = bar.hook ? ", the Hook plays here" : "";
  if (bar.pinned) return `${hook}, pinned ${CHOICE_LABEL[bar.choice]}`;
  return bar.reharmonized ? `${hook}, reharmonized by the band` : hook;
};

/** A bar's tooltip: its pin, or that the band swapped it. */
const barTitle = (bar: ChartBarData) => {
  if (bar.pinned) return `Pinned: ${CHOICE_LABEL[bar.choice]}`;
  return bar.reharmonized ? "The band reharmonized this bar in this song" : undefined;
};

/** One bar of the grid, a button that opens its options: lit while it plays, a dot where the Hook plays, dotted underneath if the band reharmonized it, a solid line if pinned. */
function ChartBar({
  bar,
  index,
  on,
  live,
  open,
  buttonRef,
  onOpen,
}: {
  bar: ChartBarData;
  index: number;
  on: boolean;
  live: boolean;
  open: boolean;
  buttonRef: (el: HTMLButtonElement | null) => void;
  onOpen: () => void;
}) {
  const mark = barMark(bar, on);
  return (
    <li aria-current={on ? "true" : undefined} className="min-w-0 border-l border-white/10 [&:nth-child(4n+1)]:border-l-0">
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={open}
        aria-controls={open ? BAR_OPTIONS_ID : undefined}
        aria-label={`Bar ${index + 1}: ${bar.chords.join(" ")}${on ? ", playing now" : ""}${barNote(bar)}. Pin its chords`}
        title={barTitle(bar)}
        onClick={onOpen}
        className={`flex h-full w-full items-center gap-1 truncate px-1.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-amber-300 ${barLook(on, live, open)}`}
      >
        {bar.hook ? (
          <span aria-hidden className={on ? undefined : "text-amber-300"}>
            •
          </span>
        ) : null}
        {bar.chords.map((c, j) => (
          <span key={j} className={mark}>
            {c}
          </span>
        ))}
      </button>
    </li>
  );
}

/**
 * A bar's options, under the grid: its chords as written, the band's pick,
 * and the swaps that fit, the one playing ticked. Arrow keys move, Enter
 * picks, Esc closes.
 */
function BarMenu({
  bar,
  index,
  menuRef,
  gridRef,
  onPick,
  onClose,
}: {
  bar: ChartBarData;
  index: number;
  menuRef: RefObject<HTMLDivElement | null>;
  /** The bars: focus moving to one of them leaves the menu to its click. */
  gridRef: RefObject<HTMLOListElement | null>;
  onPick: (c: BarChoice) => void;
  onClose: (refocus: boolean) => void;
}) {
  const move = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onClose(true);
      return;
    }
    const items = [...(menuRef.current?.querySelectorAll<HTMLButtonElement>("[role=radio]") ?? [])];
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    const to =
      e.key === "ArrowRight" || e.key === "ArrowDown"
        ? (at + 1) % items.length
        : e.key === "ArrowLeft" || e.key === "ArrowUp"
          ? (at - 1 + items.length) % items.length
          : e.key === "Home"
            ? 0
            : e.key === "End"
              ? items.length - 1
              : -1;
    if (to < 0 || items.length === 0) return;
    e.preventDefault();
    items[to]!.focus();
  };
  return (
    <div
      ref={menuRef}
      id={BAR_OPTIONS_ID}
      role="radiogroup"
      aria-label={`Bar ${index + 1}'s chords`}
      onKeyDown={move}
      onBlur={(e) => {
        // Tabbing out of the menu closes it.
        const to = e.relatedTarget as Node | null;
        if (to && !e.currentTarget.contains(to) && !gridRef.current?.contains(to)) onClose(false);
      }}
      className="mt-2 flex flex-col gap-1 text-xs"
    >
      <p className="leading-snug text-amber-100/75">
        Bar {index + 1}: {bar.hookBar ? "the Hook needs its chords, so no swaps here." : "pick its chords for the rest of this song."}
      </p>
      <div className="flex flex-wrap gap-1.5">
        {bar.options.map((o) => {
          const checked = o.kind === bar.choice;
          return (
            <button
              key={o.kind}
              type="button"
              role="radio"
              aria-checked={checked}
              tabIndex={checked ? 0 : -1}
              onClick={() => onPick(o.kind)}
              className={`flex min-h-7 ${TOUCH} items-center gap-1.5 rounded-full px-3 ring-1 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300 ${
                checked ? "bg-amber-100 text-stone-900 ring-amber-100" : "text-amber-100/80 ring-white/25 hover:text-amber-50"
              }`}
            >
              <span aria-hidden className="w-2.5">
                {checked ? "✓" : ""}
              </span>
              <span className="font-mono">{o.chords.join(" ")}</span>
              <span className={checked ? "text-stone-700" : "text-amber-100/60"}>{CHOICE_LABEL[o.kind]}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Who plays: each player on or resting, and what the lead plays. Two lines, always, so it never changes size. */
function Players() {
  const hand = useVibe((s) => s.hand);
  const program = useVibe((s) => s.program);
  const v = useMemo(() => effectiveSettings(program, hand), [program, hand]);
  const chip = (on: boolean, off?: boolean) =>
    `min-h-7 ${TOUCH} rounded-full px-3 ring-1 transition ${off ? "cursor-default opacity-50 ring-white/15 text-amber-100/75" : on ? "bg-amber-100 text-stone-900 ring-amber-100" : "text-amber-100/80 ring-white/25 hover:text-amber-50"}`;
  const resting = !v.parts.lead;

  return (
    <div role="group" aria-label="Who plays" className="flex flex-col gap-1.5 border-b border-white/10 px-3 py-2 text-xs">
      <div className="flex flex-wrap items-center gap-1.5">
        {PART_NAMES.map((p) => (
          <button
            key={p}
            type="button"
            aria-pressed={v.parts[p]}
            onClick={() => setHand({ parts: { [p]: !v.parts[p] } })}
            className={chip(v.parts[p])}
          >
            {PART_LABEL[p]}
          </button>
        ))}
        <span className="text-amber-100/75">join or rest from the next bar</span>
      </div>
      <div
        role="group"
        aria-label={resting ? "The lead plays (the lead is resting)" : "The lead plays"}
        className="flex items-center gap-1.5"
      >
        <span className="text-amber-100/75">lead plays</span>
        {LEAD_VOICES.map((voice) => (
          <button
            key={voice}
            type="button"
            aria-pressed={v.leadVoice === voice}
            aria-disabled={resting}
            onClick={() => !resting && setHand({ leadVoice: voice })}
            className={chip(v.leadVoice === voice, resting)}
          >
            {LEAD_LABEL[voice]}
          </button>
        ))}
      </div>
    </div>
  );
}

/** One suggestion chip. */
export function SuggestionChip({ label, onPick, statement }: { label: string; onPick: () => void; statement?: string }) {
  return (
    <button
      type="button"
      data-statement={statement}
      onClick={onPick}
      className="min-h-8 shrink-0 whitespace-nowrap rounded-full bg-amber-100/90 px-3 py-1 text-xs font-semibold text-stone-900 shadow-sm ring-1 ring-black/10 transition hover:bg-amber-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
    >
      {label}
    </button>
  );
}

const PauseIcon = () => (
  <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden>
    <rect x="3.5" y="2.5" width="3" height="11" rx="1" fill="currentColor" />
    <rect x="9.5" y="2.5" width="3" height="11" rx="1" fill="currentColor" />
  </svg>
);
const PlayIcon = () => (
  <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden>
    <path d="M4 2.5v11l9-5.5z" fill="currentColor" />
  </svg>
);
const NextIcon = () => (
  <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden>
    <path d="M2.5 3v10l7.5-5z" fill="currentColor" />
    <rect x="11" y="3" width="2.5" height="10" rx="1" fill="currentColor" />
  </svg>
);
const HeartIcon = ({ filled = false }: { filled?: boolean }) => (
  <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden>
    <path
      d="M8 13.5s-5.5-3.2-5.5-7A2.9 2.9 0 0 1 8 4.6a2.9 2.9 0 0 1 5.5 1.9c0 3.8-5.5 7-5.5 7z"
      fill={filled ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinejoin="round"
    />
  </svg>
);
const SpeakerIcon = () => (
  <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden className="text-amber-100/60">
    <path d="M2 6h3l4-3v10l-4-3H2z" fill="currentColor" />
    <path d="M11 5.5a3.5 3.5 0 0 1 0 5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
  </svg>
);
const CopyIcon = () => (
  <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden>
    <rect x="5" y="5" width="8.5" height="8.5" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
    <path d="M3 10.5V3.5A1 1 0 0 1 4 2.5h6.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
  </svg>
);
