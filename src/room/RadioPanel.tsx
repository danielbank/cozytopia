"use client";

/**
 * The Radio: the room's transport, fixed bottom-right. A strip with Pause/Play
 * and Next, and a readout of what the band plays (the Standard, the chord, the
 * bar and who's playing) with a line tracing the Chorus. Clicking the readout
 * opens a row of controls for right now (volume, stay on this song, the band's
 * moments, copy what's playing); clicking the lineup opens the players. How
 * the band *sounds* is shaped in Fine-tune, not here.
 *
 * In a room program it carries the model's suggestion chips; when a program
 * has no Radio, the page draws this same panel without chips. It renders into
 * <body> so an open row sits above the Board's stickies.
 */

import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import type { EngineState, PartName } from "@/music/engine";
import { getEngine, setMasterVolume } from "./audio";
import { useVibe, vibeStore } from "./vibe";
import { PART_NAMES, effectiveSettings, type HandSettings } from "./vibeSettings";
import { chordName, type Bar } from "@/music/chords";
import { pinKey, substitutionsFor } from "@/music/reharm";
import { getStandard } from "@/music/standards";
import { PHONE, useMediaQuery } from "./media";
import { LEAD_VOICES, type LeadVoice } from "@/music/instruments";

const PART_LABEL: Record<PartName, string> = { keys: "keys", bass: "bass", drums: "drums", lead: "lead" };
const LEAD_LABEL: Record<LeadVoice, string> = { vibes: "vibraphone", flute: "flute", sax: "sax", harp: "harp", xylophone: "xylophone" };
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

type Row = "controls" | "players" | "changes" | null;
type Toggle = (r: Exclude<Row, null>, el: HTMLButtonElement) => void;

/** Something asked of the band that waits for a musical boundary, shown until it happens. */
type Queued = "solo" | "keys-only" | "end" | "next";
const QUEUED_LABEL: Record<Queued, string> = {
  solo: "solo from the next phrase",
  "keys-only": "just the keys from the next phrase",
  end: "ending after this phrase",
  next: "next song after this phrase",
};
/** Give up waiting after this long (a phrase is at most a few bars). */
const QUEUE_TIMEOUT_MS = 20000;

/** The lineup's name, with a one-player band called that rather than "solo" (a moment is a solo). */
const lineupWord = (l: EngineState["lineup"]) => (l === "solo" ? "one player" : l);
const LINEUPS = ["silence", "one player", "duet", "trio", "quartet"] as const;

/** A chord for reading: chords in one bar are joined by a space, not the "·" that separates fields. */
const readChord = (c: string) => c.replaceAll(" · ", " ");

/** Taps on touch screens get 44px, without making the strip bigger for a mouse. */
const TOUCH = "pointer-coarse:min-h-11";

const isTyping = (t: EventTarget | null) => {
  const el = t as HTMLElement | null;
  return !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
};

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
    const t = setTimeout(() => setQueued((q) => (q === queued ? null : q)), QUEUE_TIMEOUT_MS);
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
  const rowEscapeRef = useRef<(() => boolean) | null>(null);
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

  // Esc or a click elsewhere closes the open row (Esc first lets the row undo its own pick).
  useEffect(() => {
    if (!row) return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (rowEscapeRef.current?.()) return;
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
        <Strip band={band} row={row} toggle={toggle} queued={queued?.what ?? null} queue={queue} rowEscapeRef={rowEscapeRef} width={phone ? "100%" : Math.min(STRIP_W, dock.maxWidth)} phone={phone} />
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
      className={phone ? "flex gap-1.5 overflow-x-auto overscroll-x-contain px-3 [scrollbar-width:none]" : "flex flex-wrap justify-end gap-1.5"}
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

/** Shortcuts while the band plays and nothing is being typed: Space pauses or plays, N moves to the next song, C shows the changes. */
function useBandShortcuts(playing: boolean, root: RefObject<HTMLDivElement | null>, toggle: Toggle, queue: (q: Queued) => void) {
  // N's "next song" shows as queued; it reads the band as it is when the key is pressed.
  const queueNext = useEffectEvent(() => queue("next"));
  useEffect(() => {
    if (!playing) return;
    const key = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target)) return;
      const onButton = (e.target as HTMLElement | null)?.closest?.("button, a, [role=button]");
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
  rowEscapeRef,
  width,
  phone,
}: {
  band: EngineState;
  row: Row;
  toggle: Toggle;
  queued: Queued | null;
  queue: (q: Queued) => void;
  rowEscapeRef: React.RefObject<(() => boolean) | null>;
  width: number | string;
  /** A full-width bar on the bottom edge: square bottom corners, clear of the home indicator. */
  phone: boolean;
}) {
  const progress = band.bars ? band.bar / band.bars : 0;

  return (
    <div
      data-band
      style={{ width, paddingBottom: phone ? "env(safe-area-inset-bottom, 0px)" : undefined }}
      className={`flex flex-col-reverse overflow-hidden ${phone ? "rounded-t-xl" : "rounded-xl"} bg-stone-900/85 text-xs text-amber-100/90 shadow-lg backdrop-blur`}
    >
      <div className="flex items-stretch">
        <TransportKeys band={band} queue={queue} />
        <div className="relative flex min-w-0 flex-1 flex-col justify-center px-3 py-1.5">
          <div className="flex min-w-0 items-baseline gap-2">
            <button
              type="button"
              data-radio-title
              aria-expanded={row === "controls"}
              aria-label={`On the changes of ${band.standard.title}. Band controls`}
              onClick={(e) => toggle("controls", e.currentTarget)}
              className="min-w-0 truncate text-left text-sm font-semibold text-amber-50 after:absolute after:inset-0 after:content-[''] focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-amber-300"
            >
              {band.standard.title}
            </button>
            <span aria-live="polite" className="ml-auto shrink-0 text-[12px] italic text-amber-300">
              {queued ? QUEUED_LABEL[queued] : ""}
            </span>
          </div>
          <div className="relative flex min-w-0 items-center gap-1 font-mono text-xs tabular-nums text-amber-100/75">
            <ChordButton band={band} open={row === "changes"} toggle={toggle} />
            <span aria-hidden>·</span>
            <span className="min-w-0 truncate">
              <Whereabouts band={band} />
            </span>
            <span aria-hidden className="ml-auto">·</span>
            <LineupButton band={band} open={row === "players"} toggle={toggle} />
          </div>
          <span aria-hidden className="absolute bottom-0 left-0 h-0.5 bg-amber-300/70 transition-[width] duration-500" style={{ width: `${progress * 100}%` }} />
        </div>
      </div>
      <OpenRow row={row} band={band} queued={queued} queue={queue} rowEscapeRef={rowEscapeRef} />
    </div>
  );
}

/** Pause/Play and Next. Next is off once the band is already moving on (ending, or on the Segue's bridge bar). */
function TransportKeys({ band, queue }: { band: EngineState; queue: (q: Queued) => void }) {
  const movingOn = band.phase !== "tune";
  const verb = band.paused ? "Play" : "Pause";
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
        aria-label="Next song"
        aria-keyshortcuts="N"
        title="Next song (N)"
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
      className={`relative z-10 -my-[5px] w-[11ch] shrink-0 truncate rounded px-0.5 py-[5px] text-left underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300 ${
        quiet ? "text-amber-100/75 decoration-amber-100/40" : "text-amber-300 decoration-amber-300/40 hover:text-amber-200"
      }`}
    >
      {chord || "changes"}
    </button>
  );
}

/** Where the band is: paused, ending, crossing to the next song, or the bar it's on (and any moment). */
function Whereabouts({ band }: { band: EngineState }) {
  if (band.paused) return <span className="text-amber-300">paused</span>;
  if (band.phase === "ending") return <span className="text-amber-300">ending{band.upNext ? ` → ${band.upNext.title}` : ""}</span>;
  if (band.phase === "segue") return <span className="text-amber-300">→ {band.upNext?.title ?? "next song"}</span>;
  return (
    <>
      bar {String(band.bar).padStart(String(band.bars).length, " ")}/{band.bars}
      {band.moment ? <span className="text-amber-300"> · {band.moment === "solo" ? "solo" : "just the keys"}</span> : null}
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
      className="relative z-10 -my-[5px] shrink-0 rounded px-0.5 py-[5px] underline decoration-amber-100/40 underline-offset-2 hover:text-amber-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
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
  rowEscapeRef,
}: {
  row: Row;
  band: EngineState;
  queued: Queued | null;
  queue: (q: Queued) => void;
  rowEscapeRef: React.RefObject<(() => boolean) | null>;
}) {
  if (row === "controls") return <Controls band={band} queued={queued} queue={queue} />;
  if (row === "players") return <Players />;
  if (row === "changes") return <Changes band={band} rowEscapeRef={rowEscapeRef} />;
  return null;
}

/** Right now: volume, stay on this song, the band's moments, copy what's playing. Always the same controls, so it never changes size. */
function Controls({ band, queued, queue }: { band: EngineState; queued: Queued | null; queue: (q: Queued) => void }) {
  const hand = useVibe((s) => s.hand);
  const program = useVibe((s) => s.program);
  const v = useMemo(() => effectiveSettings(program, hand), [program, hand]);
  const [copied, setCopied] = useState<"" | "ok" | "failed">("");
  const ending = band.phase === "ending";
  const busy = band.phase !== "tune" || band.moment !== null || queued !== null;
  const moments = [
    { kind: "solo" as const, ok: !busy && (band.liveParts.includes("lead") || band.liveParts.includes("keys")), on: band.moment === "solo" || queued === "solo" },
    { kind: "keys-only" as const, ok: !busy && v.parts.keys, on: band.moment === "keys-only" || queued === "keys-only" },
    { kind: "end" as const, ok: band.phase === "tune" && queued === null, on: ending || queued === "end" },
  ];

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
        <button
          type="button"
          aria-label={copied === "ok" ? "Copied what's playing" : copied === "failed" ? "Couldn't copy" : "Copy what's playing"}
          title="Copy what's playing"
          onClick={() => void copy()}
          className={`ml-auto flex min-h-7 min-w-7 ${TOUCH} items-center justify-center gap-1 rounded text-amber-100/75 hover:text-amber-100`}
        >
          <span aria-live="polite" className={copied === "failed" ? "text-amber-300" : undefined}>
            {copied === "ok" ? "Copied" : copied === "failed" ? "Couldn't copy" : ""}
          </span>
          <CopyIcon />
        </button>
      </div>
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
              m.on ? "font-semibold text-amber-300 no-underline" : m.ok ? "decoration-amber-300/50 hover:text-amber-50" : "cursor-default text-amber-100/75 no-underline opacity-60"
            }`}
          >
            {MOMENT_LABEL[m.kind]}
          </button>
        ))}
      </div>
    </div>
  );
}

/** One row of the chord grid, in px. */
const ROW_H = 28;
/** The grid is always this many rows tall (a 32-bar form); longer forms scroll inside it. */
const GRID_ROWS = 8;

/** A pin mark: filled while a pin plays or waits to, hollow while an unpinned bar plays its last chorus. */
function PinDot({ hollow, on }: { hollow?: boolean; on?: boolean }) {
  const ink = on ? "border-stone-900 bg-stone-900" : "border-amber-300 bg-amber-300";
  return <span aria-hidden className={`inline-block h-1.5 w-1.5 shrink-0 rounded-full border ${hollow ? (on ? "border-stone-900" : "border-amber-300") : ink}`} />;
}

/**
 * The Changes as the band plays them this Chorus, four bars to a line like a
 * lead sheet, the bar being played lit. Bars the band reharmonized this
 * Chorus are dotted; pinned ones have a dot.
 *
 * The grid is always eight rows tall and the footer always the same height,
 * so nothing here changes size: not when you pick a bar, pin, or the next
 * song is shorter. The grid is one Tab stop; arrow keys move between bars.
 */
function Changes({ band, rowEscapeRef }: { band: EngineState; rowEscapeRef: React.RefObject<(() => boolean) | null> }) {
  const list = useRef<HTMLOListElement>(null);
  const live = band.phase === "tune" && !band.paused;
  const current = band.phase === "tune" ? band.bar - 1 : -1;
  const [picked, setPicked] = useState<number | null>(null);
  /** The bar that holds the grid's one Tab stop. */
  const [cursor, setCursor] = useState<number | null>(null);
  /** Rows scrolled out of view, above and below (only forms longer than 32 bars scroll). */
  const [view, setView] = useState({ first: 0, last: GRID_ROWS - 1 });
  const pins = useVibe((s) => s.hand.pins);
  const standard = getStandard(band.standard.id);
  const count = band.chart.length;
  const rows = Math.ceil(count / 4);
  const swappable = useMemo(() => (standard ? standard.bars.map((_, i) => substitutionsFor(standard.bars, i).length > 0) : []), [standard]);

  // Keep the bar being played in view (never scrolling the page), unless you're choosing one.
  useEffect(() => {
    const ol = list.current;
    if (!ol || current < 0 || picked !== null) return;
    const row = Math.floor(current / 4);
    const first = Math.round(ol.scrollTop / ROW_H);
    if (row < first || row > first + GRID_ROWS - 1) ol.scrollTo({ top: Math.max(0, (row - 2) * ROW_H), behavior: "smooth" });
  }, [current, picked]);

  // A new song: whatever bar you were choosing belongs to the old one.
  const songId = band.standard.id;
  const [pickedFor, setPickedFor] = useState(songId);
  if (pickedFor !== songId) {
    setPickedFor(songId);
    setPicked(null);
    setCursor(null);
  }

  // Esc clears a picked bar first; the next Esc closes the row.
  useEffect(() => {
    rowEscapeRef.current = () => {
      if (picked === null) return false;
      setPicked(null);
      return true;
    };
    return () => {
      rowEscapeRef.current = null;
    };
  }, [picked, rowEscapeRef]);

  const tabStop = cursor ?? picked ?? Math.max(current, 0);
  const focusBar = (i: number) => {
    const n = Math.min(count - 1, Math.max(0, i));
    setCursor(n);
    (list.current?.children[n]?.querySelector("button") as HTMLButtonElement | null)?.focus();
  };
  const onGridKey = (e: React.KeyboardEvent, i: number) => {
    const to = gridKeyTarget(e.key, i, count);
    if (to === null) return;
    e.preventDefault();
    focusBar(to);
  };

  return (
    <div className="border-b border-white/10 px-3 py-2">
      <div className="mb-1.5 flex items-baseline justify-between gap-2 text-xs text-amber-100/75">
        <span className="truncate">
          The changes of <b className="text-amber-50">{band.standard.title}</b>, in {band.keyName}
        </span>
        <span className="shrink-0 tabular-nums">{chorusLabel(band)}</span>
      </div>
      <div className="relative">
        <ol
          ref={list}
          aria-label={`The changes of ${band.standard.title}, ${count} bars, this chorus. Arrow keys move between bars; pick one to swap its chord.`}
          onScroll={(e) => {
            const first = Math.round(e.currentTarget.scrollTop / ROW_H);
            setView({ first, last: first + GRID_ROWS - 1 });
          }}
          className="grid snap-y snap-mandatory auto-rows-[28px] grid-cols-4 content-start overflow-y-auto overscroll-contain rounded-md bg-black/25 font-mono text-xs select-none"
          style={{ height: ROW_H * GRID_ROWS }}
        >
          {band.chart.map((bar, i) => (
            <ChartBar
              key={pinKey(songId, i)}
              bar={bar}
              index={i}
              on={i === current}
              live={live}
              picked={picked === i}
              wanted={!!pins?.[pinKey(songId, i)]}
              canSwap={swappable[i] ?? true}
              tabStop={i === tabStop}
              onPick={() => {
                setCursor(i);
                setPicked((p) => (p === i ? null : i));
              }}
              onKeyDown={(e) => onGridKey(e, i)}
            />
          ))}
          {rows < GRID_ROWS ? (
            <li aria-hidden className="col-span-4 flex items-center justify-center text-amber-100/70" style={{ height: ROW_H }}>
              end of the form · then round again
            </li>
          ) : null}
        </ol>
        <ScrollHint current={current} view={view} rows={rows} count={count} />
      </div>
      {/* Fixed height: one heading line and one line of chips (or the hint and legend), whatever is picked. */}
      <div className="mt-2 h-[60px] text-xs pointer-coarse:h-24">
        {picked === null || !standard ? (
          <ChangesLegend />
        ) : (
          <BarSwaps band={band} standardBars={standard.bars} picked={picked} pinned={pins?.[pinKey(songId, picked)]} focusBar={focusBar} />
        )}
      </div>
    </div>
  );
}

/** Where an arrow, Home or End key moves the grid's focus from bar `i`; null for any other key. */
function gridKeyTarget(key: string, i: number, count: number): number | null {
  const step = ({ ArrowLeft: -1, ArrowRight: 1, ArrowUp: -4, ArrowDown: 4 } as Record<string, number>)[key];
  if (step !== undefined) return i + step;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  return null;
}

/** "ending", "segue", or which Chorus the band is on. */
function chorusLabel(band: EngineState) {
  if (band.phase === "ending") return "ending";
  if (band.phase === "segue") return "segue";
  return `chorus ${band.chorus}`;
}

const barName = (bar: Bar, keyPc: number) => bar.map((c) => chordName(c, keyPc)).join(" ");
const sameBar = (a: Bar | undefined, b: Bar) => !!a && JSON.stringify(a) === JSON.stringify(b);

const pinBar = (songId: string, i: number, bar: Bar) => setHand({ pins: { [pinKey(songId, i)]: bar } });
const unpinBar = (songId: string, i: number) => {
  const rest = { ...(vibeStore.getState().hand.pins ?? {}) };
  delete rest[pinKey(songId, i)];
  const hand = { ...vibeStore.getState().hand };
  if (Object.keys(rest).length) hand.pins = rest;
  else delete hand.pins;
  vibeStore.getState().replaceHand(hand);
};

type ChartBarData = EngineState["chart"][number];

/** Where a bar stands with pins this Chorus, or whether the band reharmonized it. */
function barStatus(bar: ChartBarData, wanted: boolean) {
  if (bar.pinned && !wanted) return "leaving"; // Unpinned, but this Chorus still plays the pin.
  if (bar.pinned) return "pinned";
  if (wanted) return "waiting"; // Pinned, but it plays from the next Chorus.
  if (bar.reharmonized) return "reharmonized";
  return "plain";
}

/** For each status: what the bar's label adds, and its tooltip. */
const BAR_NOTE = {
  leaving: [", unpinned from the next chorus", "Unpinned: back to the band's own from the next chorus"],
  pinned: [", pinned", "Pinned"],
  waiting: [", pinned from the next chorus", "Pinned: plays from the next chorus"],
  reharmonized: [", reharmonized by the band", "The band reharmonized this bar this chorus"],
  plain: ["", ""],
} as const;

/** A bar's colours: lit while it plays (dimmer when not live), then picked, then whether it has swaps. */
function barLook({ on, live, picked, canSwap }: { on: boolean; live: boolean; picked: boolean; canSwap: boolean }) {
  if (on) return live ? "bg-amber-300 text-stone-900" : "bg-amber-300/40 text-amber-50";
  if (picked) return "bg-white/15 text-amber-50";
  return canSwap ? "text-amber-50/90 hover:bg-white/10" : "text-amber-100/70 hover:bg-white/5";
}

/** One bar of the grid: lit while it plays, marked if pinned or the band reharmonized it. */
function ChartBar({
  bar,
  index,
  on,
  live,
  picked,
  wanted,
  canSwap,
  tabStop,
  onPick,
  onKeyDown,
}: {
  bar: ChartBarData;
  index: number;
  on: boolean;
  live: boolean;
  picked: boolean;
  /** You've pinned this bar (it may not play until the next Chorus). */
  wanted: boolean;
  canSwap: boolean;
  tabStop: boolean;
  onPick: () => void;
  onKeyDown: (e: React.KeyboardEvent) => void;
}) {
  const status = barStatus(bar, wanted);
  const [note, statusTitle] = BAR_NOTE[status];
  const title = statusTitle || (canSwap ? "Pick to swap this chord" : "Nothing to swap here");

  return (
    <li aria-current={on ? "true" : undefined} className="snap-start border-l border-white/10 [&:nth-child(4n+1)]:border-l-0">
      <button
        type="button"
        tabIndex={tabStop ? 0 : -1}
        aria-pressed={picked}
        aria-label={`Bar ${index + 1}: ${bar.chords.join(" ")}${on ? ", playing now" : ""}${note}${canSwap ? "" : ", nothing to swap"}`}
        title={title}
        onClick={onPick}
        onKeyDown={onKeyDown}
        style={{ height: ROW_H }}
        className={`flex w-full items-center gap-1 truncate px-1.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-amber-300 ${barLook({ on, live, picked, canSwap })} ${picked ? "shadow-[inset_0_0_0_2px_rgb(255_251_235)]" : ""}`}
      >
        {wanted || status === "leaving" ? <PinDot hollow={!wanted} on={on} /> : null}
        {bar.chords.map((c, j) => (
          <span key={j} className={bar.reharmonized && !on ? "underline decoration-dotted decoration-amber-300/70 underline-offset-2" : undefined}>
            {c}
          </span>
        ))}
      </button>
    </li>
  );
}

/** The fade at the grid's foot when there's more below, or the playing bar is scrolled out of view. */
function ScrollHint({ current, view, rows, count }: { current: number; view: { first: number; last: number }; rows: number; count: number }) {
  const playingRow = current >= 0 ? Math.floor(current / 4) : -1;
  const playingBelow = playingRow > view.last;
  const playingAbove = playingRow >= 0 && playingRow < view.first;
  const moreBelow = rows - 1 > view.last;
  if (!moreBelow && !playingAbove) return null;
  const text = playingBelow ? `playing bar ${current + 1} below` : playingAbove ? `playing bar ${current + 1} above` : `bars ${view.last * 4 + 5}–${count} below`;
  return (
    <span aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 flex h-6 items-end justify-center rounded-b-md bg-gradient-to-t from-stone-900 to-transparent pb-0.5 text-[12px] text-amber-100/80">
      {text}
    </span>
  );
}

/** What shows under the grid when no bar is picked: how to use it, and what the marks mean. */
function ChangesLegend() {
  return (
    <div className="flex h-full flex-col justify-center gap-1 leading-snug text-amber-100/75">
      <p>Pick a bar to swap its chord. A pin plays every chorus from the next one.</p>
      <p className="flex flex-wrap items-center gap-x-3">
        <span className="flex items-center gap-1">
          <PinDot /> pinned
        </span>
        <span className="flex items-center gap-1">
          <PinDot hollow /> unpinned next chorus
        </span>
        <span className="underline decoration-dotted decoration-amber-300/70 underline-offset-2">the band&apos;s own swap</span>
      </p>
    </div>
  );
}

/** The picked bar: what it plays now, the chords you could swap in (each a pin), and unpin. */
function BarSwaps({
  band,
  standardBars,
  picked,
  pinned,
  focusBar,
}: {
  band: EngineState;
  standardBars: readonly Bar[];
  picked: number;
  /** Your pin on the picked bar, if any. */
  pinned: Bar | undefined;
  focusBar: (i: number) => void;
}) {
  const songId = band.standard.id;
  const playingNow = band.chart[picked]?.chords.join(" ") ?? "";
  // What you could swap in: never what the band is already playing there (unless it's your pin).
  const subs = substitutionsFor(standardBars, picked).filter((sub) => barName(sub.bar, band.keyPc) !== playingNow || sameBar(pinned, sub.bar));

  return (
    <div role="group" aria-label={`Substitutions for bar ${picked + 1}`} className="flex h-full flex-col justify-center gap-1">
      <div className="flex min-h-6 items-center justify-between gap-2">
        <span className="truncate text-amber-100/75">
          Bar {picked + 1}, now <span className="font-mono text-amber-50">{playingNow}</span>
          {subs.length ? " · swap for" : ""}
        </span>
        <button
          type="button"
          aria-disabled={!pinned}
          aria-hidden={!pinned}
          tabIndex={pinned ? 0 : -1}
          onClick={() => {
            if (!pinned) return;
            unpinBar(songId, picked);
            // The link fades out: keep the keyboard on the bar you were changing.
            focusBar(picked);
          }}
          className={`min-h-6 ${TOUCH} shrink-0 rounded px-1 underline underline-offset-2 ${pinned ? "text-amber-100/80 hover:text-amber-50" : "pointer-events-none text-transparent no-underline"}`}
        >
          unpin
        </button>
      </div>
      <div className="flex gap-1.5 overflow-x-auto overscroll-contain select-none">
        {subs.length === 0 ? <span className="flex min-h-7 items-center text-amber-100/75">Nothing new to swap here.</span> : null}
        {subs.map((sub) => {
          const chosen = sameBar(pinned, sub.bar);
          return (
            <button
              key={sub.kind}
              type="button"
              aria-pressed={chosen}
              onClick={() => (chosen ? unpinBar(songId, picked) : pinBar(songId, picked, sub.bar))}
              className={`min-h-7 ${TOUCH} shrink-0 whitespace-nowrap rounded-full px-2.5 ring-1 transition ${chosen ? "bg-amber-300 text-stone-900 ring-amber-300" : "text-amber-100/85 ring-white/25 hover:text-amber-50"}`}
            >
              {sub.label} <span className="font-mono">{barName(sub.bar, band.keyPc)}</span>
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
          <button key={p} type="button" aria-pressed={v.parts[p]} onClick={() => setHand({ parts: { [p]: !v.parts[p] } })} className={chip(v.parts[p])}>
            {PART_LABEL[p]}
          </button>
        ))}
        <span className="text-amber-100/75">join or rest from the next bar</span>
      </div>
      <div role="group" aria-label={resting ? "The lead plays (the lead is resting)" : "The lead plays"} className="flex items-center gap-1.5">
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
      className="min-h-8 rounded-full bg-amber-100/90 px-3 py-1 text-xs font-semibold text-stone-900 shadow-sm ring-1 ring-black/10 transition hover:bg-amber-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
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
