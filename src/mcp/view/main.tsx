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
import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { useStillRect } from "@/room/stillRect";
import { createRoot } from "react-dom/client";
import { Renderer } from "@openuidev/react-lang";
import { App } from "@modelcontextprotocol/ext-apps";
import { roomLibrary } from "@/room/library";
import { Board } from "@/room/board/Board";
import { STICKY_CSS } from "@/room/Sticky";
import { PINNED_CSS } from "@/room/PinnedNote";
import { PAPER_MENU_CSS } from "@/room/paperMenu";
import { registerRooms } from "@/room/stills";
import { startVibeBridge, vibeStore } from "@/room/vibe";
import { getEngine, startAudio } from "@/room/audio";
import { sceneProgramOver } from "@/room/scenes";
import { boardStore } from "@/room/board/store";
import { landBoard, landPlan, planFor } from "@/share/landing";
import type { RoomEntry } from "@/room/rooms";
import type { StillRecord } from "@/scenes/store";
import { primeRecord } from "@/room/painting";
import type { Opened } from "@/share/snapshot";
import { registerRoomTools } from "./tools";
import { claimRoom, isSuperseded, setRoomSource, startPublishing, whenSuperseded, boardBox } from "./live";
import { arrange, offBoard, overlaps } from "../boardControl";
import { fillScreen } from "@/room/framing";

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
    const markMode = () => document.documentElement.setAttribute("data-display", app.getHostContext()?.displayMode ?? "inline");
    app.onhostcontextchanged = markMode;
    void app
      .connect()
      .then(markMode)
      .catch((e: unknown) => console.error("[cozy-mcp] connect failed", e));
  }, []);
  return result;
}

/** Put the Snapshot's Board (or System) on the wall, in memory only. */
function land(r: EmbeddedRoom): string {
  registerRooms(r.rooms);
  for (const [id, rec] of Object.entries(r.stills ?? {})) primeRecord(id, rec);
  const o = r.opened;
  if (o.board) landBoard(o.board, o.roughDay);
  else if (o.system) landPlan(planFor(o.system.plan, o.system.level, o.roughDay), o.roughDay);
  startVibeBridge();
  vibeStore.getState().replaceHand(o.vibe);
  setRoomSource({ scene: r.isScene && r.opened.room.kind === "scene" ? r.opened.room.id : null, program: r.program, title: r.title });
  tidyWhenLanded(r.tidy === true);
  startPublishing(app);
  return r.isScene ? sceneProgramOver(r.program, boardStore.getState().stickies) : r.program;
}

/**
 * Tidy once the stickies have stopped arriving (a System lands one by one) and
 * the Board is laid over the Still: always when the AI asked, otherwise only
 * when a layout saved on a wider screen overlaps or falls off this frame.
 */
function tidyWhenLanded(asked: boolean) {
  let last = boardStore.getState().stickies;
  let quiet = 0;
  const tick = setInterval(() => {
    const now = boardStore.getState().stickies;
    quiet = now === last ? quiet + 1 : 0;
    last = now;
    if (quiet < 4 || !document.querySelector("[data-board-box]")) return;
    clearInterval(tick);
    const box = boardBox();
    if (asked || overlaps(now, box).length || offBoard(now, box).length) boardStore.setState({ stickies: arrange(now, box).stickies });
  }, 150);
}

/**
 * One band at a time: every Room the host shows (inline, the side panel, an
 * earlier reply) is its own frame on the same sandbox origin. The one that
 * starts playing tells the others, and they pause.
 */
const FRAME_ID = Math.random().toString(36).slice(2);
const band = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("cozytopia-band");
const announcePlaying = () => band?.postMessage({ playing: FRAME_ID });

function TapToPlay() {
  const [state, setState] = useState<"idle" | "starting" | "playing" | "failed" | "paused">("idle");
  useEffect(() => {
    if (!band) return;
    const onMessage = (m: MessageEvent<{ playing?: string }>) => {
      if (!m.data?.playing || m.data.playing === FRAME_ID) return;
      const e = getEngine();
      if (e && e.getState().playing && !e.getState().paused) {
        e.pause();
        setState("paused");
      }
    };
    band.addEventListener("message", onMessage);
    return () => band.removeEventListener("message", onMessage);
  }, []);
  if (state === "playing") return null;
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
          announcePlaying();
          setState("playing");
        } catch (err) {
          console.error("[cozy-mcp] audio failed", err);
          setState("failed");
        }
      }}
    >
      {state === "starting"
        ? "Tuning up…"
        : state === "failed"
          ? "The band couldn't start. Tap to try again"
          : state === "paused"
            ? "▶ Play the music here"
            : "▶ Tap to start the music"}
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

/**
 * The Board laid over the picture itself. In a frame taller than the room (the
 * side pane), the canvas zooms the Still out and fills the rest with a blurred
 * band; the stickies belong on the room, not in the band.
 */
function OverTheStill({ children }: { children: ReactNode }) {
  const rect = useStillRect();
  const frameW = useSyncExternalStore(onFrameResize, frameWidth, noFrameYet);
  const frameH = useSyncExternalStore(onFrameResize, frameHeight, noFrameYet);
  if (!rect) return <div className="absolute inset-0">{children}</div>;
  // data-board-box: the Board's own box, which the AI's sticky places are measured in.
  const left = Math.max(0, rect.x), top = Math.max(0, rect.y);
  const right = Math.min(frameW, rect.x + rect.w), bottom = Math.min(frameH, rect.y + rect.h);
  return (
    <div data-board-box className="absolute" style={{ left, top, width: right - left, height: bottom - top }}>
      {children}
    </div>
  );
}

/** An older copy of the room, once the AI opened a newer one: silent, greyed, pointing down the chat. */
function useSuperseded(): boolean {
  const [gone, setGone] = useState(isSuperseded);
  useEffect(
    () =>
      whenSuperseded(() => {
        getEngine()?.pause();
        setGone(true);
      }),
    [],
  );
  return gone;
}

function Room({ r }: { r: EmbeddedRoom }) {
  const [program] = useState(() => land(r));
  const superseded = useSuperseded();
  return (
    <main className="cozy-room cozy-embed relative w-full overflow-clip bg-[#120e0b] text-amber-50">
      <style>{STICKY_CSS + PAPER_MENU_CSS + PINNED_CSS}</style>
      <Renderer response={program} library={roomLibrary} isStreaming={false} />
      <OverTheStill>
        <Board />
      </OverTheStill>
      {superseded ? (
        <div className="cozy-superseded" role="status">
          This room moved to a newer copy further down the chat.
        </div>
      ) : (
        <TapToPlay />
      )}
    </main>
  );
}

function Root() {
  const result = useToolResult();
  if (!result) return <div className="cozy-quiet">Opening the room…</div>;
  if (!result.ok) return <div className="cozy-quiet">This Snapshot didn&apos;t open.</div>;
  return <Room r={result} />;
}

// No StrictMode: landing the Board is a one-shot side effect.
createRoot(document.getElementById("root")!).render(<Root />);
