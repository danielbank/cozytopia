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
import { useEffect, useState, type ReactNode } from "react";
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
import { registerRoomTools, setRoomSource } from "./tools";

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
}
type Result = EmbeddedRoom | { ok: false; reason: string };

const app = new App({ name: "Cozytopia Room", version: "0.0.1" }, { tools: { listChanged: true } }, { autoResize: true });
// The room's own tools for the host's AI (get_room, update_room): registered before the handshake.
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
  return r.isScene ? sceneProgramOver(r.program, boardStore.getState().stickies) : r.program;
}

let clockSet = false;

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
          const Tone = await import("tone");
          if (!clockSet) {
            Tone.setContext(new Tone.Context({ clockSource: "timeout", latencyHint: "playback" }));
            clockSet = true;
          }
          const e = await startAudio();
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

/**
 * The Board laid over the picture itself. In a frame taller than the room (the
 * side pane), the canvas zooms the Still out and fills the rest with a blurred
 * band; the stickies belong on the room, not in the band.
 */
function OverTheStill({ children }: { children: ReactNode }) {
  const rect = useStillRect();
  if (!rect) return <div className="absolute inset-0">{children}</div>;
  const left = Math.max(0, rect.x), top = Math.max(0, rect.y);
  const right = Math.min(window.innerWidth, rect.x + rect.w), bottom = Math.min(window.innerHeight, rect.y + rect.h);
  return (
    <div className="absolute" style={{ left, top, width: right - left, height: bottom - top }}>
      {children}
    </div>
  );
}

function Room({ r }: { r: EmbeddedRoom }) {
  const [program] = useState(() => land(r));
  return (
    <main className="cozy-room cozy-embed relative w-full overflow-clip bg-[#120e0b] text-amber-50">
      <style>{STICKY_CSS + PAPER_MENU_CSS + PINNED_CSS}</style>
      <Renderer response={program} library={roomLibrary} isStreaming={false} />
      <OverTheStill>
        <Board />
      </OverTheStill>
      <TapToPlay />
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
