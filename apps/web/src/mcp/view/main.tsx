/**
 * PROTOTYPE (mcp-app branch): the Embedded Room, the Room as it shows inside
 * an MCP host's frame (Claude). Compiled on its own by scripts/build-mcp-view.mjs
 * into one inline HTML document; the `open_room` tool hands it what to show.
 *
 * Shows the Still with its Overlay, the Track after a tap, and the Board's
 * Stickies. Everything else the site has (Lobby, slip, Radio, Recipe…) is
 * left out. Nothing is saved: every render starts from the Snapshot.
 */

import "./memoryStorage";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useStillRect } from "@cozytopia/room/stillRect";
import { createRoot } from "react-dom/client";
import { Renderer } from "@openuidev/react-lang";
import { App } from "@modelcontextprotocol/ext-apps";
import { roomLibrary } from "@cozytopia/room/library";
import { Board } from "@cozytopia/room/board/Board";
import { STICKY_CSS } from "@cozytopia/room/Sticky";
import { PINNED_CSS } from "@cozytopia/room/PinnedNote";
import { PAPER_MENU_CSS } from "@cozytopia/room/paperMenu";
import { registerRooms } from "@cozytopia/room/stills";
import { startVibeBridge, vibeStore } from "@cozytopia/room/vibe";
import { closeAudio, getEngine, startAudio } from "@cozytopia/room/audio";
import { drawingHeld, holdDrawing, onDrawingChange } from "@cozytopia/room/drawing";
import { sceneProgramOver, withoutStickies } from "@cozytopia/room/scenes";
import { boardStore } from "@cozytopia/room/board/store";
import { landBoard, landPlan, planFor } from "@cozytopia/room/share/landing";
import type { RoomEntry } from "@cozytopia/room/rooms";
import type { StillRecord } from "@cozytopia/room/still";
import { primeRecord } from "@cozytopia/room/painting";
import type { Opened } from "@cozytopia/room/share/snapshot";
import { registerRoomTools } from "./tools";
import { watchBand } from "./band";
import { RadioPanel, useBand } from "@cozytopia/room/RadioPanel";
import { useRadio } from "@cozytopia/room/radio";
import { useUndoShortcut } from "@cozytopia/room/undoShortcut";
import { boardBoxChanged, claimRoom, fitBoardToFrame, isSuperseded, setRoomSource, startPublishing, whenSuperseded } from "./live";
import { fillScreen } from "@cozytopia/room/framing";

// No chrome in a chat app's frame to hide a zoomed-out room's band under: the Still always fills it.
fillScreen();

/** What `open_room` puts in `structuredContent`. */
export interface EmbeddedRoom {
  ok: true;
  title: string;
  /** The room's program, ready to render (a quick scene's, or the Snapshot's own). */
  program: string;
  /** Whether `program` is a quick scene's (its stickies are drawn over the Board). */
  isScene: boolean;
  opened: Opened;
  /** The designer rooms the program's Scene may name. */
  rooms: RoomEntry[];
  /** Painted Stills the program names, looked up on the server. */
  stills: Record<string, StillRecord>;
  /** Lay the stickies out tidily once they're on the wall (the AI asked, without app tools). */
  tidy?: boolean;
  /** When open_room was called, and its order: the newest copy of the room wins. */
  openedAt?: number;
  seq?: number;
}
type Result = EmbeddedRoom | { ok: false; reason: string };

/** The host's display mode, and whether it offers the other one (inline card ↔ side pane). */
type Display = { mode: "inline" | "fullscreen" | "pip"; canToggle: boolean };
let display: Display = { mode: "inline", canToggle: false };
const displayListeners = new Set<() => void>();
function readDisplay(): void {
  const ctx = app.getHostContext();
  const mode = ctx?.displayMode ?? "inline";
  const other = mode === "fullscreen" ? "inline" : "fullscreen";
  const next = { mode, canToggle: ctx?.availableDisplayModes?.includes(other) ?? false };
  document.documentElement.setAttribute("data-display", mode);
  if (next.mode === display.mode && next.canToggle === display.canToggle) return;
  display = next;
  for (const l of displayListeners) l();
}
const onDisplay = (l: () => void) => (displayListeners.add(l), () => void displayListeners.delete(l));
const useDisplay = () => useSyncExternalStore(onDisplay, () => display);

const app = new App({ name: "Cozytopia Room", version: "0.0.1" }, { tools: { listChanged: true } }, { autoResize: true });
// The room's own tools for the host's AI (get_room, update_room, arrange_board, move_stickies): registered before the handshake.
registerRoomTools(app);

function useToolResult(): Result | null {
  const [result, setResult] = useState<Result | null>(null);
  // PROTOTYPE diagnostics: what the band is doing, from the frame's console.
  useEffect(() => {
    (window as unknown as { __cozy: unknown }).__cozy = { engine: getEngine };
    const onRejection = (e: PromiseRejectionEvent) =>
      console.error("[cozy-mcp] unhandled", e.reason?.name, e.reason?.message, e.reason?.stack);
    window.addEventListener("unhandledrejection", onRejection);
    return () => window.removeEventListener("unhandledrejection", onRejection);
  }, []);
  useEffect(() => {
    app.ontoolresult = (p) => {
      const sc = p.structuredContent as Result | undefined;
      if (sc?.ok) claimRoom(sc.openedAt, sc.seq);
      setResult(sc ?? { ok: false, reason: p.isError ? "error" : "no content" });
    };
    app.onteardown = async () => {
      getEngine()?.stop?.();
      return {};
    };
    // The side pane (fullscreen) gives the room the whole frame; inline it keeps its 16:10 card.
    app.onhostcontextchanged = readDisplay;
    void app
      .connect()
      .then(readDisplay)
      .catch((e: unknown) => console.error("[cozy-mcp] connect failed", e));
  }, []);
  return result;
}

/** Put the Snapshot's Board (or System, or a Room link's stickies) on the wall, in memory only. */
function land(r: EmbeddedRoom): string {
  registerRooms(r.rooms);
  for (const [id, rec] of Object.entries(r.stills ?? {})) primeRecord(id, rec);
  const o = r.opened;
  if (o.board) landBoard(o.board, o.roughDay);
  else if (o.system) landPlan(planFor(o.system.plan, o.system.level, o.roughDay), o.roughDay);
  else if (o.stickies) boardStore.getState().arrive(o.stickies);
  startVibeBridge();
  vibeStore.getState().replaceHand(o.vibe);
  vibeStore.getState().setLook(o.look);
  setRoomSource({ scene: r.isScene && r.opened.room.kind === "scene" ? r.opened.room.id : null, program: r.program, title: r.title });
  fitBoardToFrame(r.tidy === true);
  startPublishing(app);
  if (!r.isScene) return r.program;
  // A Room link's own stickies come instead of the scene's samples.
  return o.stickies?.length ? withoutStickies(r.program) : sceneProgramOver(r.program, boardStore.getState().stickies);
}

/**
 * Before the band has started: the tap that starts it (browsers need one).
 * Once it plays, the Radio steers it, so this goes away, unless the band is
 * paused with no Radio to play it again (only the ambience was playing).
 */
function TapToPlay({ radioShown }: { radioShown: boolean }) {
  const [state, setState] = useState<"idle" | "starting" | "playing" | "failed">(() => (getEngine() ? "playing" : "idle"));
  const band = useBand();
  if (state === "playing") {
    if (radioShown || !band?.paused) return null;
    return (
      <button type="button" className="cozy-tap" onClick={() => getEngine()?.resume()}>
        <PlayIcon />
        Play the music here
      </button>
    );
  }
  return (
    <button
      type="button"
      className="cozy-tap"
      disabled={state === "starting"}
      onClick={async () => {
        setState("starting");
        try {
          // A host's CSP has no blob: (Claude's doesn't), so Tone's Worker clock never ticks: tick on timeouts.
          const e = await startAudio({ clock: "timeout" });
          if (!e.getState().playing) await e.start();
          else if (e.getState().paused) e.resume();
          watchBand();
          setState("playing");
        } catch (err) {
          console.error("[cozy-mcp] audio failed", err);
          setState("failed");
        }
      }}
    >
      {state === "idle" ? <PlayIcon /> : null}
      {state === "starting" ? "Tuning up…" : state === "failed" ? "The band couldn't start. Tap to try again" : "Tap to start the music"}
    </button>
  );
}

function PlayIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" width="14" height="14">
      <path d="M4.5 2.8v10.4a.6.6 0 0 0 .9.5l8.3-5.2a.6.6 0 0 0 0-1L5.4 2.3a.6.6 0 0 0-.9.5Z" fill="currentColor" />
    </svg>
  );
}

/**
 * Inline, the room is a card in the chat and its stickies are drawn small: this
 * asks the host for its side pane, where they read at a proper size (and back).
 * Shown only where the host offers the other mode.
 */
function SizeToggle() {
  const { mode, canToggle } = useDisplay();
  if (!canToggle) return null;
  const bigger = mode !== "fullscreen";
  const label = bigger ? "Open the room bigger" : "Back to the card in the chat";
  return (
    <button
      type="button"
      className="cozy-size"
      // Chrome a tidy layout steps around, when the frame has room for that (see arrangeHere).
      data-keep-clear="hard"
      aria-label={label}
      title={label}
      onClick={() =>
        void app
          .requestDisplayMode({ mode: bigger ? "fullscreen" : "inline" })
          .then(readDisplay)
          .catch((e: unknown) => console.warn("[cozy-mcp] display mode", e))
      }
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 16 16"
        width="16"
        height="16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {bigger ? (
          <path d="M9.5 2.5h4v4M13.5 2.5 9 7M6.5 13.5h-4v-4M2.5 13.5 7 9" />
        ) : (
          <path d="M13 7H9V3M9 7l4.5-4.5M3 9h4v4M7 9l-4.5 4.5" />
        )}
      </svg>
    </button>
  );
}

/** The host frame's size, re-rendering when the host resizes it; no clamp before there is a frame. */
function onFrameResize(l: () => void): () => void {
  window.addEventListener("resize", l);
  return () => window.removeEventListener("resize", l);
}
const frameWidth = () => window.innerWidth;
const frameHeight = () => window.innerHeight;
const noFrameYet = () => Infinity;

/** The Radio's strip (or a phone's bar) and its gap, in px from the frame's bottom. */
const RADIO_CLEAR = 64;

/**
 * The Board laid over the picture itself, clipped to the frame: the Still
 * covers the frame (fillScreen), so its edges can run past it.
 */
function OverTheStill({ radioShown, children }: { radioShown: boolean; children: ReactNode }) {
  const rect = useStillRect();
  const frameW = useSyncExternalStore(onFrameResize, frameWidth, noFrameYet);
  const frameH = useSyncExternalStore(onFrameResize, frameHeight, noFrameYet);
  // The box changes size with the Radio and nothing else: the Board fits itself again.
  useEffect(() => boardBoxChanged(), [radioShown]);
  if (!rect) return <div className="absolute inset-0">{children}</div>;
  // data-board-box: the Board's own box, which the AI's sticky places are measured in.
  const left = Math.max(0, rect.x),
    top = Math.max(0, rect.y);
  // While the Radio shows, its height stays clear along the bottom, so no sticky is laid out under it.
  const right = Math.min(frameW, rect.x + rect.w),
    bottom = Math.min(frameH - (radioShown ? RADIO_CLEAR : 0), rect.y + rect.h);
  return (
    <div data-board-box className="absolute" style={{ left, top, width: right - left, height: bottom - top }}>
      {children}
    </div>
  );
}

/**
 * An older copy of the room, once the AI opened a newer one: greyed, pointing
 * down the chat, and frozen for good. Its band and audio context close, and
 * its canvas keeps its last frame, so it costs the newer copy nothing (on a
 * phone, a copy that kept drawing starved the newer one's band).
 */
function useSuperseded(): boolean {
  const [gone, setGone] = useState(isSuperseded);
  useEffect(() => {
    const freeze = () => {
      holdDrawing("replaced", true);
      void closeAudio();
      setGone(true);
    };
    if (isSuperseded()) freeze();
    return whenSuperseded(freeze);
  }, []);
  return gone;
}

/** Out of view (scrolled past in the chat), the room stops drawing; the band plays on. */
function useOffscreenHold() {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    // Several entries can queue up (out and back in during a fast scroll): the last is now.
    const io = new IntersectionObserver((entries) => holdDrawing("offscreen", !entries.at(-1)!.isIntersecting));
    io.observe(el);
    return () => {
      io.disconnect();
      holdDrawing("offscreen", false);
    };
  }, []);
  return ref;
}

function Room({ r }: { r: EmbeddedRoom }) {
  const [program] = useState(() => land(r));
  const superseded = useSuperseded();
  const ref = useOffscreenHold();
  const held = useSyncExternalStore(onDrawingChange, drawingHeld);
  const programRadio = useRadio((x) => x.mounted > 0);
  const band = useBand();
  // The plain Radio shows only once some player is in; the program's always.
  const radioShown = !superseded && (programRadio || (band?.liveParts.length ?? 0) > 0);
  // A replaced copy is frozen: no ⌘Z into its Board.
  useUndoShortcut(!superseded);
  return (
    <main
      ref={ref}
      className={`cozy-room cozy-embed relative w-full overflow-clip bg-(--cozy-night) text-amber-50${held ? " cozy-held" : ""}`}
    >
      <style>{STICKY_CSS + PAPER_MENU_CSS + PINNED_CSS}</style>
      {/* First in the tab order (they're placed absolutely): starting the band, and the room's size. */}
      {superseded ? null : (
        <>
          <TapToPlay radioShown={radioShown} />
          <SizeToggle />
        </>
      )}
      <Renderer response={program} library={roomLibrary} isStreaming={false} />
      <OverTheStill radioShown={radioShown}>
        <Board />
      </OverTheStill>
      {superseded ? (
        <div className="cozy-superseded" role="status">
          This room moved to a newer copy further down the chat.
        </div>
      ) : (
        <>
          {/* The program's Radio when it has one (its chips are hidden here), else a plain one. */}
          {programRadio ? null : <RadioPanel />}
        </>
      )}
    </main>
  );
}

/** How long to wait for the host to hand the room over before saying so. */
const ARRIVAL_MS = 15000;

function Root() {
  const result = useToolResult();
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (result) return;
    const t = setTimeout(() => setLate(true), ARRIVAL_MS);
    return () => clearTimeout(t);
  }, [result]);
  if (!result) {
    return (
      <div className="cozy-quiet" role="status">
        {late ? (
          <>
            <p>The room didn&apos;t arrive.</p>
            <p className="cozy-quiet-more">Ask your AI to open it again.</p>
          </>
        ) : (
          <p>Opening the room…</p>
        )}
      </div>
    );
  }
  if (!result.ok) {
    return (
      <div className="cozy-quiet" role="alert">
        <p>This Snapshot didn&apos;t open.</p>
        {result.reason && result.reason !== "error" && result.reason !== "no content" ? (
          <p className="cozy-quiet-more">Why: {result.reason}</p>
        ) : null}
        <p className="cozy-quiet-more">Ask your AI to fix the Snapshot and open the room again.</p>
      </div>
    );
  }
  return <Room r={result} />;
}

// No StrictMode: landing the Board is a one-shot side effect.
createRoot(document.getElementById("root")!).render(<Root />);
