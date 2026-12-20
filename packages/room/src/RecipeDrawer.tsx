"use client";

/**
 * How it's built: the room's program, shown as paper.
 *
 *   - The tape: a thin strip of sticky paper along the bottom edge, beside
 *     the request slip, showing only the statement being written. When the build
 *     finishes it folds to "Built from N lines", then to a stub. Click it to
 *     open the drawer.
 *   - The drawer: the whole program on a tall sheet of sticky paper down the
 *     left edge, one statement per row, grouped Scene · Band · Board · Radio.
 *     `?judge=1` opens it (and this browser remembers).
 *
 * Each line is linked to what it made: when a statement finishes, its row
 * flashes and its thing in the room pulses (a sticky, a Radio chip, a lamp,
 * the window glass, the now-playing bar). Hovering a row outlines its thing;
 * hovering a thing highlights its row.
 *
 * A Patch streams as its own lines, marked "~ changed" or "+ added" against
 * the room on screen; then the rows it replaced flash in the full program.
 */

import { PHONE, REDUCED_MOTION_QUERY, useMediaQuery } from "./media";
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { delivery, ledgerKey } from "./board/delivery";
import { PAPER } from "./paper";
import { stillMaskPlacement, stillRect, useStillRect, type StillRect } from "./stillRect";
import { completePrefix, type PatchStream } from "./patch";
import { useRoomStore } from "./store";
import { decode, foldLine, groupStatements, markPatch, readProgram, type PatchMark, type Statement, type Token } from "./recipe";
import { RECIPE_LINES, focusRecipe } from "./recipeOpen";
import { OPENUI_URL } from "./credits";

/** The header's quiet toggle. On a phone it's just the icon, and the recipe opens as a full-screen sheet. */
export function RecipeToggle({
  open,
  onToggle,
  buttonRef,
  className,
}: {
  open: boolean;
  onToggle: () => void;
  buttonRef: RefObject<HTMLButtonElement | null>;
  className: string;
}) {
  return (
    <button
      ref={buttonRef}
      type="button"
      aria-pressed={open}
      onClick={onToggle}
      className={`${className} recipe-toggle`}
      aria-label="How it's built"
    >
      <CardIcon />
      <span className="pill-word">How it&rsquo;s built</span>
    </button>
  );
}

function CardIcon() {
  return (
    <svg aria-hidden width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
      <rect x="2.5" y="2.5" width="11" height="11" rx="1" />
      <path d="M5 6h6M5 8.5h6M5 11h3.5" />
    </svg>
  );
}

function Chevron() {
  return (
    <svg
      aria-hidden
      width="10"
      height="10"
      viewBox="0 0 10 10"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="m3.5 2 3 3-3 3" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg aria-hidden width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <path d="m4 4 8 8M12 4l-8 8" />
    </svg>
  );
}

// --- Where things are on the page -------------------------------------------

interface Anchors {
  vw: number;
  vh: number;
  /** Left edge of the Radio, if it's showing. */
  radioLeft: number | null;
  /** Bottom of the top bar. */
  barBottom: number;
  /** Top of the request slip (the drawer's lines stop above it). */
  slipTop: number | null;
  /** Right edge of the request slip (the drawer moves beside it when the slip is tall). */
  slipRight: number | null;
}

const sameAnchors = (a: Anchors, b: Anchors) =>
  a.vw === b.vw &&
  a.vh === b.vh &&
  a.radioLeft === b.radioLeft &&
  a.barBottom === b.barBottom &&
  a.slipTop === b.slipTop &&
  a.slipRight === b.slipRight;

/** Not a phone: the tape shows, and the drawer sits beside the slip rather than filling the screen. */
const useWide = () => !useMediaQuery(PHONE);

/**
 * The page chrome the recipe fits between, kept current as it mounts, resizes
 * and flips. It only keeps checking while `active` (something of the recipe
 * can show).
 */
function useAnchors(active: boolean): Anchors {
  const [a, setA] = useState<Anchors>({ vw: 1440, vh: 900, radioLeft: null, barBottom: 64, slipTop: null, slipRight: null });
  useEffect(() => {
    const watched = new WeakSet<Element>();
    const measure = () => {
      const radio = document.querySelector("[data-radio]");
      const bar = document.querySelector("[data-bar]");
      const slip = document.querySelector(".request-slip");
      for (const el of [radio, bar, slip]) {
        if (el && !watched.has(el)) {
          watched.add(el);
          ro.observe(el);
        }
      }
      const next: Anchors = {
        vw: window.innerWidth,
        vh: window.innerHeight,
        radioLeft: radio ? Math.round(radio.getBoundingClientRect().left) : null,
        barBottom: bar ? Math.round(bar.getBoundingClientRect().bottom) : 64,
        slipTop: slip ? Math.round(slip.getBoundingClientRect().top) : null,
        slipRight: slip ? Math.round(slip.getBoundingClientRect().right) : null,
      };
      setA((prev) => (sameAnchors(prev, next) ? prev : next));
    };
    const ro = new ResizeObserver(measure);
    measure();
    // The Radio and the slip come and go with the room: look again now and then while the recipe can show.
    const t = active ? setInterval(measure, 700) : undefined;
    window.addEventListener("resize", measure);
    return () => {
      clearInterval(t);
      ro.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [active]);
  return a;
}

/** The slip is 340px wide on its back; the tape starts clear of that, so it never moves when the slip turns over. */
const SLIP_BACK = 340;
const TAPE_MAX = 560;

// --- What each line made ----------------------------------------------------

type Thing = { kind: "el"; find: () => HTMLElement | null } | { kind: "lamp"; name: string } | { kind: "glass" } | null;

const q = (sel: string) => () => document.querySelector<HTMLElement>(sel);

/** The sticky a statement landed as, in this generation. */
function stickyFor(name: string): HTMLElement | null {
  const s = delivery.store.getState();
  const id = s.generation ? s.landed[ledgerKey(s.generation.id, name)] : undefined;
  return id ? document.querySelector<HTMLElement>(`[data-sticky-id="${CSS.escape(id)}"]`) : null;
}

function thingOf(s: Statement): Thing {
  const name = s.name;
  if (!name) return null;
  switch (s.comp) {
    case "Sticky":
    case "Timer":
    case "Countdown":
      return { kind: "el", find: () => stickyFor(name) };
    case "Suggest":
      return { kind: "el", find: q(`[data-statement="${CSS.escape(name)}"]`) };
    case "Radio":
      return { kind: "el", find: q("[data-radio-chips]") };
    case "Track":
    case "Player":
    case "Bed":
      return { kind: "el", find: q("[data-band]") };
    case "Lamp":
    case "Steam": {
      const lit = foldLine(s.src).find((t) => t.kind === "str");
      return lit ? { kind: "lamp", name: decode(lit.full ?? lit.text) } : null;
    }
    case "Rain":
    case "Snow":
    case "Scene":
    case "Painted":
      return { kind: "glass" };
    default:
      return null;
  }
}

/** A lamp's (or a steaming cup's) spot on screen, from its mark on the Still. */
function lampPoint(name: string): { x: number; y: number } | null {
  const r = stillRect();
  const st = useRoomStore.getState();
  const l = st.lamps[name] ?? st.scene?.marks[name] ?? st.scene?.props?.[name];
  if (!r || !l) return null;
  return { x: r.x + l.x * r.w, y: r.y + l.y * r.h };
}

/** Restart a one-shot pulse on an element (a data attribute, so React never clears it mid-pulse). */
function pulseElement(el: HTMLElement) {
  delete el.dataset.recipePulse;
  void el.offsetWidth;
  el.dataset.recipePulse = "";
  const t = Number(el.dataset.recipePulseT ?? 0);
  if (t) clearTimeout(t);
  el.dataset.recipePulseT = String(window.setTimeout(() => delete el.dataset.recipePulse, 1300));
}

// --- Rendering a line -------------------------------------------------------

const MARK_LABEL: Record<Exclude<PatchMark, "same">, string> = { changed: "~ changed", added: "+ added" };

/**
 * A name for each token that stays with it when the line is rewritten: its
 * text, and which repeat of that text it is. A token's position would shift
 * when something is added earlier in the line.
 */
function tokenIds(tokens: Token[]): string[] {
  const seen = new Map<string, number>();
  return tokens.map((t) => {
    const base = `${t.kind}:${t.full ?? t.text}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return `${base}#${n}`;
  });
}

/**
 * A statement's tokens, coloured. `oneLine` (the tape): no break hints at all,
 * since Chrome breaks at a <wbr> even under nowrap and the line would climb
 * off the strip.
 */
export function Tokens({
  tokens,
  family,
  expandable,
  rowKey,
  expanded,
  onExpand,
  oneLine,
}: {
  tokens: Token[];
  family: string | null;
  expandable?: boolean;
  rowKey?: string;
  expanded?: ReadonlySet<string>;
  onExpand?: (k: string) => void;
  oneLine?: boolean;
}) {
  const ids = tokenIds(tokens);
  return (
    <>
      {tokens.map((t, i) => {
        const id = ids[i]!;
        const prev = tokens[i - 1];
        // Spaces only where the program has them: around "=" and after commas. They're where a row may wrap.
        const space = i > 0 && (t.kind === "op" || prev?.kind === "op" || prev?.text === ",") ? " " : "";
        let node;
        if (t.kind === "str" && t.full && expandable && rowKey && onExpand) {
          const k = `${rowKey}:${id}`;
          const open = expanded?.has(k) ?? false;
          node = (
            <button
              type="button"
              className={`tk tk-str tk-fold ${open ? "is-open" : ""}`}
              aria-expanded={open}
              title={open ? "Fold this text" : "Show all of this text"}
              onClick={() => onExpand(k)}
            >
              {open ? t.full : t.text}
            </button>
          );
        } else {
          node = <span className={`tk tk-${t.kind} ${t.kind === "comp" && family ? `fam-${family}` : ""}`}>{t.text}</span>;
        }
        return (
          <Fragment key={id}>
            {space}
            {/* A long call may wrap after its opening bracket, never inside a token. */}
            {prev?.text === "(" && !oneLine ? <wbr /> : null}
            {t.swatch ? (
              <span className="tk">
                <span className="tk-swatch" style={{ background: PAPER[t.swatch].bg, borderColor: PAPER[t.swatch].ink }} aria-hidden />
                {node}
              </span>
            ) : (
              node
            )}
          </Fragment>
        );
      })}
    </>
  );
}

// --- Linking lines to things -------------------------------------------------

type Ring = { id: number; x: number; y: number; hover: boolean };
type GlassFx = { id: number; hover: boolean };

interface LinkInputs {
  statements: Statement[];
  patch: PatchStream | null;
  patchStatements: Statement[];
  marks: ReadonlyMap<string, PatchMark>;
  roomKey: number;
  streaming: boolean;
  /** Hovering a thing highlights its row only while the drawer is open. */
  open: boolean;
}

/**
 * `setTimeout` for as long as the component is mounted: whatever is still
 * pending when it unmounts is cancelled, so no flash or pulse lands after.
 */
function useLater(): (fn: () => void, ms: number) => void {
  const pending = useRef(new Set<ReturnType<typeof setTimeout>>());
  useEffect(() => {
    const ids = pending.current;
    return () => {
      ids.forEach(clearTimeout);
      ids.clear();
    };
  }, []);
  return (fn, ms) => {
    const id = setTimeout(() => {
      pending.current.delete(id);
      fn();
    }, ms);
    pending.current.add(id);
  };
}

/**
 * Each line linked to what it made: as a statement finishes, its row flashes
 * and its thing pulses; hovering a row outlines its thing, and hovering a
 * thing highlights its row.
 */
function useLineLinks({ statements, patch, patchStatements, marks, roomKey, streaming, open }: LinkInputs) {
  const [flashing, setFlashing] = useState<ReadonlySet<string>>(new Set());
  const [linkedRow, setLinkedRow] = useState<string | null>(null);
  const [rings, setRings] = useState<Ring[]>([]);
  const [glass, setGlassFx] = useState<GlassFx | null>(null);
  const fxId = useRef(0);
  const later = useLater();

  const flashRows = (keys: string[]) => {
    if (!keys.length) return;
    setFlashing((f) => new Set([...f, ...keys]));
    later(
      () =>
        setFlashing((f) => {
          const next = new Set(f);
          for (const k of keys) next.delete(k);
          return next;
        }),
      1250,
    );
  };

  /** Pulse what a statement made, once it has appeared (a sticky lands a moment after its line). */
  const pulseThing = (s: Statement) => {
    const thing = thingOf(s);
    if (!thing) return;
    if (thing.kind === "el") {
      let tries = 0;
      const attempt = () => {
        const el = thing.find();
        if (el) pulseElement(el);
        else if (tries++ < 4) later(attempt, 200);
      };
      later(attempt, 120);
    } else if (thing.kind === "lamp") {
      later(() => {
        const p = lampPoint(thing.name);
        if (!p) return;
        const id = ++fxId.current;
        setRings((r) => [...r.filter((x) => x.hover), { id, ...p, hover: false }]);
        later(() => setRings((r) => r.filter((x) => x.id !== id)), 1300);
      }, 150);
    } else if (s.comp !== "Scene") {
      // The Scene's own arrival is the room fading in; weather gets a shimmer on the glass.
      const id = ++fxId.current;
      setGlassFx({ id, hover: false });
      later(() => setGlassFx((g) => (g?.id === id ? null : g)), 1300);
    }
  };

  /** Hovering a row outlines its thing. */
  const linkThing = (s: Statement, on: boolean) => {
    const thing = thingOf(s);
    if (!thing) return;
    if (thing.kind === "el") {
      const el = thing.find();
      if (el) {
        if (on) el.dataset.recipeHover = "";
        else delete el.dataset.recipeHover;
      }
    } else if (thing.kind === "lamp") {
      const p = on ? lampPoint(thing.name) : null;
      const ring = p ? { id: ++fxId.current, ...p, hover: true } : null;
      setRings((r) => [...r.filter((x) => !x.hover), ...(ring ? [ring] : [])]);
    } else {
      setGlassFx(on ? { id: ++fxId.current, hover: true } : null);
    }
  };

  // Statements that finish while the program streams: flash and pulse. A
  // room re-opened whole (no stream) arrives quietly.
  const seen = useRef<{ room: number; names: Set<string>; streaming: boolean }>({ room: -1, names: new Set(), streaming: false });
  useEffect(() => {
    const st = seen.current;
    if (st.room !== roomKey) {
      st.room = roomKey;
      st.names = new Set();
    }
    const live = streaming || st.streaming;
    st.streaming = streaming;
    const fresh = statements.filter((s) => s.complete && s.name && !st.names.has(s.name));
    fresh.forEach((s) => st.names.add(s.name!));
    if (!live || patch) return;
    flashRows(fresh.map((s) => s.name!));
    fresh.forEach(pulseThing);
  }, [statements, roomKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // A Patch: each of its lines pulses its thing as it finishes; when the
  // Patch is done, the rows it replaced flash in the full program.
  const seenPatch = useRef<{ base: string | null; names: Set<string>; streaming: boolean }>({
    base: null,
    names: new Set(),
    streaming: false,
  });
  useEffect(() => {
    const st = seenPatch.current;
    if (!patch) {
      seenPatch.current = { base: null, names: new Set(), streaming: false };
      return;
    }
    if (st.base !== patch.base || (patch.streaming && !st.streaming)) {
      st.base = patch.base;
      st.names = new Set();
    }
    const ended = st.streaming && !patch.streaming;
    st.streaming = patch.streaming;
    const fresh = patchStatements.filter((s) => s.complete && s.name && marks.get(s.name) !== "same" && !st.names.has(s.name));
    fresh.forEach((s) => st.names.add(s.name!));
    flashRows(fresh.map((s) => `p:${s.name}`));
    fresh.forEach(pulseThing);
    if (ended) flashRows([...marks].filter(([, m]) => m !== "same").map(([n]) => n));
  }, [patch]); // eslint-disable-line react-hooks/exhaustive-deps

  // Hovering a thing highlights its row (stickies, chips and the now-playing bar).
  const statementsRef = useRef(statements);
  useEffect(() => {
    statementsRef.current = statements;
  });
  useEffect(() => {
    if (!open) return;
    const nameOf = (comp: string) => statementsRef.current.find((s) => s.comp === comp && s.name)?.name ?? null;
    const rowFor = (el: Element | null): string | null => {
      const hit = el?.closest("[data-sticky-id], [data-statement], [data-band], [data-radio-chips]");
      if (!hit) return null;
      if (hit instanceof HTMLElement && hit.dataset.statement) return hit.dataset.statement;
      if (hit.hasAttribute("data-band")) return nameOf("Track");
      if (hit.hasAttribute("data-radio-chips")) return nameOf("Radio");
      const id = hit.getAttribute("data-sticky-id");
      const s = delivery.store.getState();
      const g = s.generation?.id;
      if (!g || !id) return null;
      const hitKey = Object.entries(s.landed).find(([k, v]) => v === id && k.startsWith(`${g}:`))?.[0];
      return hitKey ? hitKey.slice(g.length + 1) : null;
    };
    const over = (e: PointerEvent) => setLinkedRow(rowFor(e.target as Element));
    document.addEventListener("pointerover", over);
    return () => {
      document.removeEventListener("pointerover", over);
      setLinkedRow(null);
    };
  }, [open]);

  return { flashing, linkedRow, rings, glass, linkThing };
}

/** What the lines made, pointed at in the room. */
function RecipeFx({ rings, glass }: { rings: Ring[]; glass: GlassFx | null }) {
  const scene = useRoomStore((s) => s.scene);
  const frame = useStillRect();
  return (
    <div className="recipe-fx" aria-hidden>
      {rings.map((r) => (
        <span key={r.id} className={`recipe-ring ${r.hover ? "is-hover" : ""}`} style={{ left: r.x, top: r.y }} />
      ))}
      {glass && scene ? (
        <span key={glass.id} className={`recipe-glass ${glass.hover ? "is-hover" : ""}`} style={glassMask(scene, frame)} />
      ) : null}
    </div>
  );
}

// --- The tape ----------------------------------------------------------------

interface TapeProps {
  phase: Phase;
  patching: boolean;
  statements: Statement[];
  patchStatements: Statement[];
  markOf: (name: string | null | undefined) => PatchMark;
  /** Whether the last change was a Patch (the finished tape says what it changed). */
  isPatch: boolean;
  changedCount: number;
  roomKey: number;
  left: number;
  width: number;
  onOpen: () => void;
}

type TapeLine = { s: Statement; mark: PatchMark | null; index: number };

/** The statement being written: the Patch's newest line while patching, else the program's. */
function tapeLineOf(
  patching: boolean,
  statements: Statement[],
  patchStatements: Statement[],
  markOf: TapeProps["markOf"],
): TapeLine | null {
  if (patching) {
    const s = patchStatements.at(-1);
    // No mark until the name is written: "added" vs "changed" depends on it.
    return s ? { s, mark: s.name ? markOf(s.name) : null, index: patchStatements.length } : null;
  }
  const s = statements.at(-1);
  return s ? { s, mark: null, index: statements.length } : null;
}

/** The strip beside the request slip: the statement being written, then "Built from N lines", then a stub. */
function RecipeTape({
  phase,
  patching,
  statements,
  patchStatements,
  markOf,
  isPatch,
  changedCount,
  roomKey,
  left,
  width,
  onOpen,
}: TapeProps) {
  const line = tapeLineOf(patching, statements, patchStatements, markOf);
  const lineCount = statements.length;
  // Folded: "Built from N lines" for a few seconds if there's room for it, then a stub.
  const done = phase === "built" && width >= 260 ? builtLabel(isPatch, changedCount, lineCount) : null;
  let content;
  if (phase !== "writing") content = <TapeDone key={done ? "built" : "stub"} label={done} />;
  else if (line) content = <TapeWriting line={line} roomKey={roomKey} />;
  else content = <span className="recipe-tape-label">{patching ? "Changing the room…" : "Writing the room…"}</span>;

  return (
    <button
      type="button"
      data-keep-clear
      onClick={() => {
        onOpen();
        focusRecipe();
      }}
      className={`recipe-tape is-${phase} flex phone:hidden`}
      style={{ left, ["--tape-w" as string]: `${width}px` }}
      aria-label={
        phase === "writing"
          ? "The AI is writing the room. Open How it's built to read along."
          : `Open How it's built: the room's ${lineCount} lines.`
      }
    >
      {content}
    </button>
  );
}

/** What a finished build or Patch did, for the folded tape. */
function builtLabel(isPatch: boolean, changedCount: number, lineCount: number): string {
  if (!isPatch) return `Built from ${lineCount} lines`;
  if (!changedCount) return "Nothing changed";
  return `Changed ${changedCount} ${changedCount === 1 ? "line" : "lines"}`;
}

/** The folded tape: what the build did, or just "How it's built". */
function TapeDone({ label }: { label: string | null }) {
  return (
    <span className="recipe-tape-label recipe-tape-feed">
      {label ?? "How it’s built"}
      <Chevron />
    </span>
  );
}

/** The tape while a line is being written: its number (or Patch mark), and the line feeding in. */
function TapeWriting({ line, roomKey }: { line: TapeLine; roomKey: number }) {
  const tapeRef = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    // Keep the newest characters in view as a long line is written.
    const el = tapeRef.current;
    if (!el) return;
    el.scrollLeft = el.scrollWidth;
    // Fade the start only when the line's beginning has scrolled out of view.
    el.toggleAttribute("data-overflow", el.scrollWidth > el.clientWidth + 1);
  });
  return (
    <>
      {line.mark && line.mark !== "same" ? (
        <span className={`recipe-mark mark-${line.mark}`}>{MARK_LABEL[line.mark]}</span>
      ) : (
        <span className="recipe-tape-num">{line.index}</span>
      )}
      <span ref={tapeRef} className="recipe-tape-line" aria-hidden>
        <span key={`${roomKey}:${line.index}`} className="recipe-tape-feed">
          <Tokens tokens={foldLine(line.s.src)} family={line.s.family} oneLine />
          {!line.s.complete ? <span className="recipe-caret" /> : null}
        </span>
      </span>
    </>
  );
}

// --- The recipe's moving parts ------------------------------------------------

/** A Patch's statements and how each one changes the room. */
function usePatchMarks(patch: PatchStream | null) {
  const patchStatements = useMemo(() => (patch ? readProgram(patch.text, patch.streaming) : []), [patch]);
  // Marks only change when a statement completes, not on every streamed chunk.
  const patchBase = patch?.base ?? null;
  const patchDone = patch ? (patch.streaming ? completePrefix(patch.text) : patch.text) : "";
  const marks = useMemo(
    () => (patchBase !== null ? markPatch(patchBase, patchDone) : new Map<string, PatchMark>()),
    [patchBase, patchDone],
  );
  const baseNames = useMemo(() => new Set(patchBase !== null ? readProgram(patchBase, false).map((s) => s.name) : []), [patchBase]);
  /** A patch statement's mark; one still being written is "changed" if the room already has it. */
  const markOf = (name: string | null | undefined): PatchMark =>
    name ? (marks.get(name) ?? (baseNames.has(name) ? "changed" : "added")) : "added";
  const changedCount = [...marks.values()].filter((m) => m !== "same").length;
  return { patchStatements, marks, markOf, changedCount };
}

/** What the screen reader hears when a build or a Patch finishes. */
function builtMessage(text: string, isPatch: boolean, changedCount: number): string {
  if (!isPatch) return `Built from ${readProgram(text, false).length} lines.`;
  if (!changedCount) return "Nothing in the room's code changed.";
  return `Changed ${changedCount} ${changedCount === 1 ? "line" : "lines"} of the room's code.`;
}

/** The tape's phases (writing, built for a moment, then a stub), and one announcement when a build finishes. */
function useBuildPhase({
  writing,
  text,
  isPatch,
  changedCount,
}: {
  writing: boolean;
  text: string;
  isPatch: boolean;
  changedCount: number;
}) {
  const [phase, setPhase] = useState<Phase>(writing ? "writing" : "stub");
  const [wasWriting, setWasWriting] = useState(writing);
  const [announcement, setAnnouncement] = useState({ id: 0, text: "" });
  if (writing !== wasWriting) {
    setWasWriting(writing);
    setPhase(writing ? "writing" : "built");
    if (!writing && text) {
      const message = builtMessage(text, isPatch, changedCount);
      setAnnouncement((a) => ({ id: a.id + 1, text: message }));
    }
  }
  useEffect(() => {
    if (phase !== "built") return;
    const t = setTimeout(() => setPhase("stub"), 5000);
    return () => clearTimeout(t);
  }, [phase]);
  return { phase, announcement };
}

/**
 * The drawer follows the live line while you're at the bottom; scroll up and
 * it stays put, offering "Live" to catch up.
 */
function useFollowLive({ text, open, patching, writing }: { text: string; open: boolean; patching: boolean; writing: boolean }) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  // Whether the reader has scrolled off the newest line; set by the scroll itself.
  const [away, setAway] = useState(false);
  // "Live" only means something while a build is streaming (a Patch streams at the top).
  const behind = away && writing && !patching;

  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    following.current = el.scrollHeight - el.scrollTop - el.clientHeight <= 24;
    setAway(!following.current);
  };
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || !open) return;
    if (patching) return; // a Patch streams at the top
    if (following.current) el.scrollTop = el.scrollHeight;
  }, [text, open]); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || !open) return;
    // A Patch streams at the top; a finished recipe opens at its first line; a build follows its newest.
    if (patching || !writing) {
      el.scrollTop = 0;
      following.current = el.scrollHeight <= el.clientHeight + 24;
    } else {
      el.scrollTop = el.scrollHeight;
      following.current = true;
    }
  }, [patching, open]); // eslint-disable-line react-hooks/exhaustive-deps
  const catchUp = () => {
    const el = scrollRef.current;
    if (!el) return;
    const reduce = window.matchMedia(REDUCED_MOTION_QUERY).matches;
    el.scrollTo({ top: el.scrollHeight, behavior: reduce ? "auto" : "smooth" });
    following.current = true;
    setAway(false);
  };
  return { scrollRef, behind, onScroll, catchUp };
}

/** The tape runs from clear of the slip's back to the Radio (or the screen's edge). */
function tapePlacement(anchors: Anchors): { left: number; width: number } {
  const left = 16 + Math.min(SLIP_BACK, anchors.vw - 32) + 12;
  const room = (anchors.radioLeft ?? anchors.vw - 16) - 16 - left;
  return { left, width: Math.max(0, Math.min(TAPE_MAX, room)) };
}

/** Catch up to the line being written, after scrolling away from it. */
function LiveButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className="recipe-live" onClick={onClick}>
      <svg
        aria-hidden
        width="10"
        height="10"
        viewBox="0 0 10 10"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M5 1.5v7M2 5.5l3 3 3-3" />
      </svg>
      Live
    </button>
  );
}

interface DrawerProps {
  drawerRef: RefObject<HTMLElement | null>;
  scrollRef: RefObject<HTMLDivElement | null>;
  open: boolean;
  beside: boolean;
  /** Where it sits on a desktop; none on a phone, where it's a full-screen sheet. */
  style?: CSSProperties;
  onClose: () => void;
  onScroll: () => void;
  behind: boolean;
  onCatchUp: () => void;
  children: ReactNode;
}

/** The drawer: the recipe's title and close, its lines, and "Live" when you've scrolled away from the newest. */
function RecipeDrawer({ drawerRef, scrollRef, open, beside, style, onClose, onScroll, behind, onCatchUp, children }: DrawerProps) {
  return (
    <aside
      ref={drawerRef}
      role="region"
      aria-labelledby="recipe-title"
      className={`recipe-drawer ${open ? "is-open" : ""} ${beside ? "is-beside" : ""}`}
      style={style}
      inert={!open}
      data-keep-clear={open ? "" : undefined}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          onClose();
        }
      }}
    >
      <header className="recipe-head">
        <div className="recipe-head-row">
          <h2 id="recipe-title" className="recipe-title">
            How it&rsquo;s built
          </h2>
          <a
            className="recipe-badge"
            href={OPENUI_URL}
            target="_blank"
            rel="noopener noreferrer"
            title="OpenUI, by Thesys: the language this room is written in"
          >
            OpenUI Lang
          </a>
          <button type="button" className="recipe-close" onClick={onClose} aria-label="Close the recipe">
            <CloseIcon />
          </button>
        </div>
        <p className="recipe-sub">
          Each line builds part of the room. ·{" "}
          <a href="/privacy" target="_blank" className="underline underline-offset-2">
            Privacy
          </a>
        </p>
      </header>

      <div ref={scrollRef} id={RECIPE_LINES} className="recipe-scroll" tabIndex={0} aria-label="The recipe's lines" onScroll={onScroll}>
        {children}
      </div>

      {behind ? <LiveButton onClick={onCatchUp} /> : null}
    </aside>
  );
}

/** Over the stickies, between the top bar and the request slip; beside the slip when it's too tall to fit above. */
/** The gutter between the drawer and the request slip: the same 8px as between the Tip jar and Share. */
const SLIP_GAP = 8;

function drawerPlacement(anchors: Anchors): { beside: boolean; style: CSSProperties } {
  const top = anchors.barBottom + 6;
  const above = anchors.slipTop !== null ? anchors.slipTop - SLIP_GAP - top : Infinity;
  if (above < MIN_DRAWER_H && anchors.slipRight !== null)
    return { beside: true, style: { top, bottom: 22, left: anchors.slipRight + SLIP_GAP } };
  return { beside: false, style: { top, bottom: anchors.slipTop !== null ? Math.max(0, anchors.vh - anchors.slipTop + SLIP_GAP) : 0 } };
}

// --- The recipe ---------------------------------------------------------------

interface Props {
  text: string;
  streaming: boolean;
  patch: PatchStream | null;
  roomKey: number;
  open: boolean;
  onOpen: () => void;
  onClose: () => void;
  /** Where focus goes back to when the drawer closes. */
  toggleRef: RefObject<HTMLButtonElement | null>;
}

type Phase = "writing" | "built" | "stub";

export function Recipe({ text, streaming, patch, roomKey, open, onOpen, onClose, toggleRef }: Props) {
  const wide = useWide();
  const patching = !!patch?.streaming;
  const anchors = useAnchors(wide && (open || !!text || patching));
  const statements = useMemo(() => readProgram(text, streaming), [text, streaming]);
  const { patchStatements, marks, markOf, changedCount } = usePatchMarks(patch);
  const grouped = useMemo(() => groupStatements(statements), [statements]);
  const writing = streaming || patching;

  const { phase, announcement } = useBuildPhase({ writing, text, isPatch: !!patch, changedCount });

  // --- Linking lines to things ---
  const { flashing, linkedRow, rings, glass, linkThing } = useLineLinks({
    statements,
    patch,
    patchStatements,
    marks,
    roomKey,
    streaming,
    open,
  });

  // --- The drawer: focus, Esc, following the live line ---
  const drawerRef = useRef<HTMLElement>(null);

  const close = () => {
    const inside = drawerRef.current?.contains(document.activeElement);
    onClose();
    if (inside) toggleRef.current?.focus();
  };
  const closeRef = useRef(close);
  useEffect(() => {
    closeRef.current = close;
  });
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const a = document.activeElement;
      // Esc belongs to whatever has focus (the slip's draft, a sticky being edited) unless that's the drawer or nothing.
      if (a && a !== document.body && !drawerRef.current?.contains(a)) return;
      closeRef.current();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  const { scrollRef, behind, onScroll, catchUp } = useFollowLive({ text, open, patching, writing });

  // --- Expanding folded strings ---
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const toggleExpand = (k: string) =>
    setExpanded((e) => {
      const n = new Set(e);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });

  const tape = tapePlacement(anchors);
  const showTape = !open && (!!text || patching) && tape.width >= 140;

  const row = (s: Statement, i: number, opts: { key: string; mark?: PatchMark | null; num?: number }) => {
    const live = !s.complete;
    const mark = opts.mark && opts.mark !== "same" ? opts.mark : null;
    return (
      <div
        key={opts.key}
        className={`recipe-row ${live ? "is-live" : ""} ${flashing.has(opts.key) ? "is-flash" : ""} ${linkedRow && s.name === linkedRow && !opts.key.startsWith("p:") ? "is-linked" : ""}`}
        data-family={s.family ?? undefined}
        onPointerEnter={() => linkThing(s, true)}
        onPointerLeave={() => linkThing(s, false)}
      >
        <span className="recipe-margin" aria-hidden>
          {mark ? (mark === "added" ? "+" : "~") : (opts.num ?? i + 1)}
        </span>
        <Tokens tokens={foldLine(s.src)} family={s.family} expandable rowKey={opts.key} expanded={expanded} onExpand={toggleExpand} />
        {mark ? <span className={`recipe-mark mark-${mark}`}>{MARK_LABEL[mark]}</span> : null}
        {live ? <span className="recipe-caret" aria-hidden /> : null}
      </div>
    );
  };
  const numberOf = new Map(statements.map((s, i) => [s, i + 1]));

  // Over the stickies, between the top bar and the request slip (which stays usable below it).
  // When the slip is tall (turned over to Fine-tune) there's no room above it: the drawer stands beside it instead.
  // On a phone the drawer is a full-screen sheet (RECIPE_CSS), so it isn't placed against the slip.
  const { beside, style: drawerStyle } = wide ? drawerPlacement(anchors) : { beside: false, style: undefined };

  return (
    <>
      <style>{RECIPE_CSS}</style>

      <RecipeFx rings={rings} glass={glass} />

      {showTape ? (
        <RecipeTape
          phase={phase}
          patching={patching}
          statements={statements}
          patchStatements={patchStatements}
          markOf={markOf}
          isPatch={!!patch}
          changedCount={changedCount}
          roomKey={roomKey}
          left={tape.left}
          width={tape.width}
          onOpen={onOpen}
        />
      ) : null}

      <RecipeDrawer
        drawerRef={drawerRef}
        scrollRef={scrollRef}
        open={open}
        beside={beside}
        style={drawerStyle}
        onClose={close}
        onScroll={onScroll}
        behind={behind}
        onCatchUp={catchUp}
      >
        {!text && !patching ? <p className="recipe-empty">The recipe appears here, line by line, as the AI writes the room.</p> : null}

        {patching ? (
          <section className="recipe-changes" aria-label="Changing the room">
            <h3 className="recipe-group">Changing the room</h3>
            {patchStatements.length ? (
              patchStatements.map((s, i) => row(s, i, { key: `p:${s.name ?? i}`, mark: markOf(s.name) }))
            ) : (
              <p className="recipe-empty">Reading your request…</p>
            )}
          </section>
        ) : null}

        {grouped.root.map((s) => row(s, 0, { key: s.name ?? "root", num: numberOf.get(s) }))}
        {grouped.groups.map((g) => (
          <section key={g.family} aria-label={g.label}>
            <h3 className="recipe-group">{g.label}</h3>
            {g.statements.map((s, i) => row(s, i, { key: s.name ?? `${g.family}:${i}`, num: numberOf.get(s) }))}
          </section>
        ))}
        {grouped.pending.map((s, i) => row(s, i, { key: `pending:${i}`, num: numberOf.get(s) }))}
      </RecipeDrawer>

      <div className="sr-only" aria-live="polite">
        <p key={announcement.id}>{announcement.text}</p>
      </div>
    </>
  );
}

/** The window glass as a CSS mask, placed where the canvas drew the Still. */
function glassMask(scene: { still: string; mask: string | null; view?: string | null }, frame: StillRect | null): CSSProperties {
  const common: CSSProperties = { ...stillMaskPlacement(frame), maskRepeat: "no-repeat", WebkitMaskRepeat: "no-repeat" };
  if (scene.mask) {
    return { ...common, maskImage: `url("${scene.mask}")`, WebkitMaskImage: `url("${scene.mask}")`, maskMode: "luminance" };
  }
  // A two-layer room: the glass is where the room picture is see-through.
  const layers = `linear-gradient(#000 0 0), url("${scene.still}")`;
  return { ...common, maskImage: layers, WebkitMaskImage: layers, maskComposite: "exclude", WebkitMaskComposite: "xor" };
}

const EASE = "cubic-bezier(0.16, 1, 0.3, 1)";
const GLOW = "255, 226, 150";

/** Below this much height over the slip, the drawer moves beside it. */
const MIN_DRAWER_H = 260;

const RECIPE_CSS = `
.recipe-toggle { display: inline-flex; align-items: center; gap: 6px; }
.recipe-toggle[aria-pressed="true"] { box-shadow: inset 0 0 0 1px rgba(253, 230, 138, .65); color: #fef3c7; }

/* The stickies' paper, in the request slip's cream. */
.recipe-tape, .recipe-drawer {
  background-color: var(--color-paper);
  background-image: radial-gradient(rgba(0,0,0,.035) 1px, transparent 1px);
  background-size: 4px 4px;
  color: var(--color-ink);
  box-shadow: 0 1px 2px rgba(0,0,0,.12), 0 6px 14px -6px rgba(0,0,0,.25);
}

/* --- The tape --- */
.recipe-tape {
  position: absolute; bottom: 22px; z-index: 30;
  height: 28px; align-items: center; gap: 10px;
  padding: 0 12px;
  border: 0; border-radius: 2px; cursor: pointer; text-align: left;
  interpolate-size: allow-keywords;
  width: fit-content; max-width: var(--tape-w);
  transition: width 420ms ${EASE};
}
.recipe-tape.is-writing { width: var(--tape-w); }
.recipe-tape:focus-visible { outline: 2px solid var(--color-ink-blue); outline-offset: 3px; }
.recipe-tape:hover .recipe-tape-label { text-decoration: underline; text-underline-offset: 3px; }
.recipe-tape-num { flex: none; font: 600 11px/1 ui-monospace, "SF Mono", Menlo, Consolas, monospace; font-variant-numeric: tabular-nums; color: #736b80; min-width: 2ch; text-align: right; }
.recipe-tape-line {
  flex: 1; min-width: 0; overflow: hidden; white-space: nowrap;
  font: 12.5px/28px ui-monospace, "SF Mono", Menlo, Consolas, monospace;
}
.recipe-tape-line[data-overflow] { mask-image: linear-gradient(90deg, transparent 0, #000 18px); }
.recipe-tape-feed { display: inline-block; animation: recipe-feed 240ms ${EASE} both; }
/* The tape is one line: the drawer's rows may wrap between tokens, the tape never does. */
.recipe-tape-feed, .recipe-tape-feed * { white-space: nowrap !important; }
@keyframes recipe-feed { from { transform: translateX(-14px); opacity: .25; } to { transform: none; opacity: 1; } }
.recipe-tape-label {
  display: inline-flex; align-items: center; gap: 6px; white-space: nowrap;
  font-size: 12px; font-weight: 600; line-height: 28px; color: var(--color-ink-blue);
}

/* --- The drawer --- */
.recipe-drawer {
  display: flex;
  position: absolute; left: 0; z-index: 45;
  width: min(380px, calc(100vw - 2rem)); flex-direction: column;
  border-radius: 0 2px 2px 0;
  background-image: linear-gradient(to bottom, #efe6cf 0, #efe6cf 14px, transparent 14px), radial-gradient(rgba(0,0,0,.035) 1px, transparent 1px);
  background-size: 100% 100%, 4px 4px;
  overflow: hidden; /* nothing paints past the paper, however small it gets */
  transform: translateX(-104%); visibility: hidden;
  transition: transform 200ms cubic-bezier(0.7, 0, 0.84, 0), visibility 0s linear 200ms;
}
/* Beside a tall slip: a free-standing sheet, faded in rather than slid from the edge. */
.recipe-drawer.is-beside { border-radius: 2px; transform: translateY(8px); opacity: 0; transition: transform 200ms ease-in, opacity 200ms ease-in, visibility 0s linear 200ms; }
.recipe-drawer.is-beside.is-open { transform: none; opacity: 1; transition: transform 280ms ${EASE}, opacity 280ms ${EASE}, visibility 0s; }
.recipe-drawer.is-open { transform: none; visibility: visible; transition: transform 340ms ${EASE}, visibility 0s; }
/* A phone: a full-screen sheet over everything (the Radio and the top bar too), sliding up. */
@media ${PHONE} {
  .recipe-drawer {
    position: fixed; inset: 0; z-index: 70; width: auto; border-radius: 0;
    padding: env(safe-area-inset-top, 0px) 0 env(safe-area-inset-bottom, 0px);
    transform: translateY(100%);
  }
  .recipe-close { width: 44px; height: 44px; }
}
.recipe-head { flex: none; padding: 20px 14px 8px 16px; border-bottom: 1px solid rgba(0,0,0,.08); }
.recipe-head-row { display: flex; align-items: center; gap: 8px; }
.recipe-title { margin: 0; font-size: 13px; font-weight: 600; line-height: 1.3; color: var(--color-ink); }
.recipe-badge { font: 11px/1.3 ui-monospace, "SF Mono", Menlo, Consolas, monospace; color: #6b6478; text-decoration: underline; text-decoration-color: transparent; text-underline-offset: 2px; transition: text-decoration-color 150ms; }
.recipe-badge:hover, .recipe-badge:focus-visible { text-decoration-color: currentColor; outline: none; }
.recipe-badge:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; border-radius: 2px; }
.recipe-close {
  margin-left: auto; display: grid; place-items: center; width: 32px; height: 32px; margin-right: -6px;
  border: 0; border-radius: 4px; background: none; color: var(--color-ink-muted); cursor: pointer;
}
.recipe-close:hover { background: rgba(43,74,139,.08); color: var(--color-ink-blue); }
.recipe-close:focus-visible { outline: 2px solid var(--color-ink-blue); outline-offset: 1px; }
.recipe-sub { margin: 2px 0 0; font-size: 12px; line-height: 1.4; color: var(--color-ink-muted); }

.recipe-scroll {
  flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain;
  padding: 0 12px 24px 0;
  font: 12.5px/20px ui-monospace, "SF Mono", Menlo, Consolas, monospace;
  scrollbar-color: rgba(107,95,74,.45) transparent; scrollbar-width: thin;
}
.recipe-scroll:focus-visible { outline: 2px solid var(--color-ink-blue); outline-offset: -2px; }
.recipe-scroll ::selection { background: rgba(43,74,139,.2); }
.recipe-group { margin: 0; padding: 14px 0 2px 36px; font-family: ui-sans-serif, system-ui, sans-serif; font-size: 12px; font-weight: 600; line-height: 18px; color: var(--color-ink-muted); }
.recipe-empty { margin: 0; padding: 14px 8px 0 36px; font-family: ui-sans-serif, system-ui, sans-serif; font-size: 13px; line-height: 18px; color: var(--color-ink-muted); }
.recipe-changes { padding-bottom: 12px; border-bottom: 1px solid rgba(0,0,0,.1); }

.recipe-row {
  position: relative; padding: 0 4px 0 calc(36px + 2ch); text-indent: -2ch;
  border-radius: 2px; transition: background-color 160ms ease-out;
}
.recipe-row:hover, .recipe-row.is-linked { background-color: rgba(43,74,139,.07); }
.recipe-row.is-live { background-color: rgba(253,230,138,.28); }
.recipe-row.is-flash { animation: recipe-row-flash 1.2s ease-out; }
@keyframes recipe-row-flash { from { background-color: rgba(240,200,110,.55); } to { background-color: transparent; } }
.recipe-margin {
  position: absolute; left: 0; width: 23px; text-indent: 0; text-align: right;
  font-size: 10.5px; font-variant-numeric: tabular-nums; color: #736b80;
}
.recipe-mark {
  display: inline-block; text-indent: 0; margin-left: 1ch; padding: 0 4px; border-radius: 3px;
  font: 600 10.5px/16px ui-sans-serif, system-ui, sans-serif; white-space: nowrap; vertical-align: 1px;
}
.recipe-tape .recipe-mark { margin-left: 0; flex: none; }
.mark-added { color: #2f6b3a; background: rgba(47,107,58,.1); }
.mark-changed { color: var(--color-ink-blue); background: rgba(43,74,139,.1); }

/* Ink by what a line builds. */
.tk { white-space: nowrap; }
/* Long strings wrap inside the drawer instead of running past it (the tape keeps one line). */
.recipe-row .tk-str, .recipe-row .tk-action { white-space: normal; overflow-wrap: anywhere; }
.tk-name { color: #6b6478; }
.tk-op, .tk-punct, .tk-text { color: #736b80; }
.tk-comp { font-weight: 700; }
.fam-room { color: var(--color-ink); }
.fam-scene { color: var(--color-ink-blue); }
.fam-band { color: #7a2e5a; }
.fam-board { color: #2f5a34; }
.fam-radio { color: #9a4a14; }
.tk-str { color: #7d5a36; }
.tk-num { color: #1f3a4d; font-variant-numeric: tabular-nums; }
.tk-ref { color: #3a3f55; }
.tk-action { color: #9a4a14; font-style: italic; }
.tk-fold {
  font: inherit; text-indent: 0; padding: 0; border: 0; background: none; cursor: pointer; text-align: left;
  text-decoration: underline dotted rgba(125,90,54,.6); text-underline-offset: 3px;
}
.tk-fold:hover { text-decoration-style: solid; }
.tk-fold:focus-visible { outline: 2px solid var(--color-ink-blue); outline-offset: 1px; border-radius: 2px; }
.tk-fold.is-open { white-space: normal; overflow-wrap: anywhere; display: inline; }
.tk-swatch { display: inline-block; width: 10px; height: 10px; margin-right: 3px; border: 1px solid; border-radius: 2px; vertical-align: -1px; text-indent: 0; }

.recipe-caret { display: inline-block; width: 2px; height: 1.05em; margin-left: 1px; vertical-align: -2px; background: var(--color-ink-blue); animation: recipe-caret 1s steps(1) infinite; }
@keyframes recipe-caret { 50% { opacity: 0; } }

.recipe-live {
  position: absolute; left: 50%; bottom: 10px; transform: translateX(-50%);
  display: inline-flex; align-items: center; gap: 5px; min-height: 32px; padding: 0 12px;
  border: 1px solid var(--color-ink-blue); border-radius: 999px; background: var(--color-paper); color: var(--color-ink-blue); cursor: pointer;
  font: 600 12px/1 ui-sans-serif, system-ui, sans-serif; box-shadow: 0 4px 10px -4px rgba(0,0,0,.35);
}
.recipe-live:focus-visible { outline: 2px solid var(--color-ink-blue); outline-offset: 2px; }

/* --- What a line made --- */
.recipe-fx { position: absolute; inset: 0; z-index: 20; pointer-events: none; overflow: hidden; }
.recipe-ring {
  position: absolute; width: 72px; height: 72px; margin: -36px 0 0 -36px; border-radius: 50%;
  border: 2px solid rgba(${GLOW}, .95); box-shadow: 0 0 18px rgba(${GLOW}, .45);
  animation: recipe-ring 1.2s ${EASE} both;
}
.recipe-ring.is-hover { animation: none; border-style: dashed; transform: none; opacity: 1; }
@keyframes recipe-ring { from { transform: scale(.45); opacity: 1; } to { transform: scale(1.7); opacity: 0; } }
.recipe-glass {
  position: absolute; inset: 0;
  background: linear-gradient(105deg, transparent 30%, rgba(255,250,235,.42) 50%, transparent 70%) no-repeat;
  background-size: 300% 100%;
  animation: recipe-shimmer 1.2s ${EASE} both;
}
.recipe-glass.is-hover { animation: none; background: rgba(${GLOW}, .16); }
@keyframes recipe-shimmer { from { background-position: 100% 0; opacity: 1; } 80% { opacity: 1; } to { background-position: 0 0; opacity: 0; } }

[data-recipe-pulse] { animation: recipe-pulse 1.2s ${EASE}; }
@keyframes recipe-pulse {
  from { outline: 3px solid rgba(${GLOW}, 1); outline-offset: 2px; }
  to { outline: 3px solid rgba(${GLOW}, 0); outline-offset: 12px; }
}
[data-recipe-hover] { outline: 2px dashed rgba(${GLOW}, .95); outline-offset: 5px; }

@media (prefers-reduced-motion: reduce) {
  .recipe-tape { transition: none; }
  .recipe-tape-feed { animation: recipe-fade 160ms ease-out both; }
  .recipe-drawer, .recipe-drawer.is-open { transform: none; opacity: 0; transition: opacity 160ms ease-out, visibility 0s linear 160ms; }
  .recipe-drawer.is-open { opacity: 1; transition: opacity 160ms ease-out, visibility 0s; }
  .recipe-caret { animation: none; }
  .recipe-ring { animation: recipe-fade-out 1.2s ease-out both; }
  .recipe-glass { animation: recipe-fade-out 1.2s ease-out both; background: rgba(255,250,235,.22); }
  [data-recipe-pulse] { animation: recipe-pulse-still 1.2s ease-out; }
  @keyframes recipe-fade { from { opacity: 0; } to { opacity: 1; } }
  @keyframes recipe-fade-out { from { opacity: 1; } to { opacity: 0; } }
  @keyframes recipe-pulse-still {
    from { outline: 3px solid rgba(${GLOW}, 1); outline-offset: 6px; }
    to { outline: 3px solid rgba(${GLOW}, 0); outline-offset: 6px; }
  }
}
`;
