"use client";

/**
 * Everything Cozytopia does, on one page:
 *   - Recorded scenes replayed through OpenUI's real <Renderer>
 *   - Live rooms: a prompt streamed from the model as OpenUI Lang
 *   - The mixer: band, tempo, Standard, ambience Beds, weather, hour, lamps
 *   - The window mask, shown on demand (weather only falls through the glass)
 *   - The Board: your own stickies (drag, resize, rotate, edit, tick) and the Vibe sticky
 *   - Now playing: the chord, bar and lineup as the band plays
 */

import dynamic from "next/dynamic";
import { Dock } from "@cozytopia/room/Dock";
import { KeepAwake } from "@cozytopia/room/KeepAwake";
import { PINNED_CSS } from "@cozytopia/room/PinnedNote";
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState, type RefObject } from "react";
import { Renderer } from "@openuidev/react-lang";
import { getEngine, noteAudioCause, startAudio } from "@cozytopia/room/audio";
import type { AudioCause } from "@cozytopia/room/volume";
import { roomLibrary } from "@cozytopia/room/library";
import type { RoomEntry } from "@cozytopia/room/rooms";
import { startBoardSync } from "@cozytopia/room/board/sync";
import { setPlanAgainHandler } from "@cozytopia/room/board/planAgain";
import { ADD_MENU_CSS, AddStickyMenu } from "@cozytopia/room/board/AddStickyMenu";
import { TRASH_CSS, TrashMenu } from "@cozytopia/room/board/TrashMenu";
import { PAPER_MENU_CSS } from "@cozytopia/room/paperMenu";
import { PILL_CSS, PencilIcon, PlanIcon, WindowIcon } from "@cozytopia/room/chromeIcons";
import { flushFeedback, sendRequest, setRequestSender, setUndoRoomHandler, useRequest } from "@cozytopia/room/board/request";
import { SPAN_HEADER } from "@cozytopia/room/feedback";
import { setPageHandlers } from "@cozytopia/room/share/inPageApi";
import { RadioPanel } from "@cozytopia/room/RadioPanel";
import { useUndoShortcut } from "@cozytopia/room/undoShortcut";
import { requestFromAction, useRadio } from "@cozytopia/room/radio";
import { currentSettings, startVibeBridge, syncVibe, vibeStore } from "@cozytopia/room/vibe";
import {
  setRoomWords,
  setlist,
  setlistAwaitRoom,
  setlistLeftRoom,
  setlistNewRoom,
  setlistPatched,
  startSetlistBridge,
} from "@cozytopia/room/setlistBridge";
import { isEmptyHand, sanitizeHand, vibeContext } from "@cozytopia/room/vibeSettings";
import { roomTraceSession } from "@cozytopia/room/traceSession";
import { boardContext, completeStatements, delivery, newGenerationId, useDeliveryFeed } from "@cozytopia/room/board/delivery";
import { setLiveStream } from "@cozytopia/room/moments";
import { boardStore } from "@cozytopia/room/board/store";
import { loadRoom, saveRoom, type SavedRoom } from "@cozytopia/room/session";
import { STICKY_CSS } from "@cozytopia/room/Sticky";
import { registerRooms } from "@cozytopia/room/stills";
import { newRequest, preloadRoom, usePaintStore } from "@cozytopia/room/painting";
import { paintedContext, paintedIn, replaceStill, sceneReady, sceneTimezone, withStillIds } from "@cozytopia/room/painted";
import { PaintVeil } from "@cozytopia/room/PaintVeil";
import { useRoomStore } from "@cozytopia/room/store";
import { stillMaskPlacement, useStillRect, type StillRect } from "@cozytopia/room/stillRect";
import { completePrefix, isNewRoom, mergePatch, patchNames, placeUndecided, roomTitle, type PatchStream } from "@cozytopia/room/patch";
import { failureMessage } from "@cozytopia/room/resting";
import { Recipe, RecipeToggle } from "@cozytopia/room/RecipeDrawer";
import { focusRecipe, useRecipeOpen } from "@cozytopia/room/recipeOpen";
import { Lobby } from "@/lobby/Lobby";
import type { BuiltPlan } from "@cozytopia/room/planning/PlanningPad";
import { landSystem, quietWall } from "@cozytopia/room/planning/land";
import { RoomTouch } from "@cozytopia/room/RoomTouch";
import { useStore } from "zustand";
import { setRoughDay } from "@cozytopia/room/board/roughDay";
import { PlacePicker } from "@/lobby/PlacePicker";
import { prefetchQuickWeather, sceneNow } from "@/lobby/quickWeather";
import { placeName } from "@/lobby/places";
import { RECORDED_SCENES, patchPromptOptions, roomPromptOptions, sceneProgramOver, withoutStickies } from "@cozytopia/room/scenes";
import { useRoomHistory } from "@cozytopia/room/useRoomHistory";
import { withoutSceneSamples, type Opened } from "@cozytopia/room/share/snapshot";
import { beforeCount, landBoard, landingStore, landPlan, planFor, showBar, type LandingBar as Bar } from "@cozytopia/room/share/landing";
import { LandingBar } from "@cozytopia/room/share/LandingBar";
import { ShareTab } from "@cozytopia/room/share/ShareTab";
import { TipJar } from "@cozytopia/room/TipJar";
import { UpvoteNote } from "@cozytopia/room/UpvoteNote";
import { forgetOpeningLink, useShareLinks } from "@cozytopia/room/share/useShareLinks";

/** The clock, for events and effects (never read during render). */
const now = () => Date.now();

// --- Streaming: recorded replay and live generation share one text buffer ---

/** How a live request ended: a Patch to the room on screen, a new room, or nothing reached the room. */
type RequestOutcome = { kind: "patch"; names: string[] } | { kind: "new-room" } | { kind: "failed"; error?: string };

/**
 * The Board (with its Markdown) and the planning pad are loaded apart from the
 * Lobby, so a phone's first visit parses less script; both are fetched once
 * the page is idle, so they're there by the time a room or the pad opens.
 */
const loadBoard = () => import("@cozytopia/room/board/Board");
const loadPlanningPad = () => import("@cozytopia/room/planning/PlanningPad");
const Board = dynamic(() => loadBoard().then((m) => m.Board));
const PlanningPad = dynamic(() => loadPlanningPad().then((m) => m.PlanningPad));
function preloadLater() {
  const idle = window.requestIdleCallback ?? ((fn: () => void) => setTimeout(fn, 1500));
  idle(() => {
    void loadBoard();
    void loadPlanningPad();
  });
}

/** A program as it's shown and saved: painted Stills' ids written in, and a failed look change's Still put back. */
function withPaintEdits(program: string): string {
  const { ids, restore } = usePaintStore.getState();
  const out = withStillIds(program, ids);
  return restore ? replaceStill(out, restore.words, restore.to) : out;
}

function useProgram(prompts: { full: string; patch: string }) {
  const [text, setRawText] = useState("");
  const setText = useCallback((t: string) => setRawText(withPaintEdits(t)), []);
  const [streaming, setStreaming] = useState(false);
  /** A live request is on its way, but the current room is still showing. */
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The last Patch, raw (the room's program is `text`, with it merged in). */
  const [patch, setPatch] = useState<PatchStream | null>(null);
  /** Bumped on every halt, so a replay waiting on its still knows it was cancelled. */
  const run = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abort = useRef<AbortController | null>(null);
  /** The last live room, saved for "Continue your room". */
  const liveRoom = useRef<Omit<SavedRoom, "v" | "savedAt" | "delivered" | "vibe"> | null>(null);

  const halt = () => {
    run.current++;
    setLiveStream(null);
    setPending(false);
    // A replay or stream that's cut off isn't streaming any more (else every scene button stays dead).
    setStreaming(false);
    if (timer.current) clearTimeout(timer.current);
    abort.current?.abort();
    timer.current = null;
    abort.current = null;
  };

  /** Each room mounts a fresh Renderer, so no effect from the last room lingers. */
  const [roomKey, setRoomKey] = useState(0);

  /** Empty the room (without touching any request in flight). */
  const resetRoom = () => {
    delivery.endGeneration();
    setText("");
    setError(null);
    setPatch(null);
    // The program's settings start over; hand settings are the caller's call.
    vibeStore.getState().resetProgram();
    useRoomStore.getState().reset();
    usePaintStore.setState({ toast: null });
    syncVibe();
    setRoomKey((k) => k + 1);
  };

  /** Stop everything and clear the room so the next program builds from nothing. */
  const clear = () => {
    halt();
    resetRoom();
    // A scene playing isn't a reply to rate.
    flushFeedback();
    useRequest.getState().setReply(null);
  };

  /**
   * A Recorded stream: its stickies are temporary (and, for a quick scene, that scene's own).
   * `onStart` runs once its Room has started, and never if it's cancelled first.
   */
  const replay = (program: string, scene?: string, onStart?: () => void) => {
    clear();
    setStreaming(true);
    let i = 0;
    const tick = () => {
      const n = 2 + Math.floor(Math.random() * 4);
      const next = Math.min(program.length, i + n);
      const chunk = program.slice(i, next);
      i = next;
      setText(program.slice(0, i));
      if (i >= program.length) {
        setStreaming(false);
        return;
      }
      timer.current = setTimeout(tick, chunk.includes("\n") ? 260 : 32 + Math.random() * 30);
    };
    // The new generation starts once the old program is off screen and the
    // new room's still is ready, so the code never runs ahead of the room.
    const mine = run.current;
    const ready = preloadRoom(program);
    timer.current = setTimeout(() => {
      void ready.then(() => {
        if (run.current !== mine) return;
        delivery.startGeneration({ id: newGenerationId(), temporary: true, ...(scene ? { scene } : {}) });
        onStart?.();
        tick();
      });
    }, 500);
  };

  /** Re-open a saved live room: rendered whole, its stickies already delivered. `onStart` as for `replay`. */
  const resume = (room: SavedRoom, onStart?: () => void) => {
    clear();
    const mine = run.current;
    // A painted room opens on its own picture when the store answers quickly.
    const ready = Promise.all([preloadRoom(room.program), new Promise((r) => setTimeout(r, 50))]);
    void ready.then(() => {
      if (run.current !== mine) return;
      delivery.startGeneration({ id: room.generation, temporary: false }, room.delivered, room);
      onStart?.();
      setStreaming(false);
      setText(room.program);
    });
  };

  /**
   * A live request. `request` is what the model sees (the prompt plus the
   * board and the room's settings).
   *
   * With a room on screen (`base`, its finished program), the answer is a
   * Patch: its complete statements merge into the room as they stream, the
   * Renderer stays mounted and the band keeps playing. A Patch that names a
   * different place is a new room after all.
   *
   * A new room keeps the current one playing until its Scene has arrived, so
   * sending never leaves you in a dark, silent room. `onNewRoom` runs as it
   * swaps in. If nothing reaches the room, the room is left as it was.
   */
  const generate = async (
    prompt: string,
    request: string,
    base: string | null,
    opts: { stickies: boolean; save: boolean },
    onNewRoom: () => void,
  ): Promise<RequestOutcome> => {
    halt();
    setError(null);
    newRequest();
    // The last reply's 👎 goes now; this reply can be rated once it's built.
    flushFeedback();
    useRequest.getState().setReply(null);
    let mode: "patch" | "new" = base ? "patch" : "new";
    if (mode === "patch") {
      delivery.continueGeneration();
      setPatch({ base: base!, text: "", streaming: true });
      setStreaming(true);
    } else setPending(true);
    const generation = newGenerationId();
    /** This request's own statements (not the base it patches) may play band moments. */
    const live = `${generation}-live`;
    let liveLines = -1;
    let program = "";
    let swapped = false;
    const swapIn = () => {
      if (swapped) return;
      swapped = true;
      if (timer.current) clearTimeout(timer.current);
      resetRoom();
      delivery.startGeneration({ id: generation, temporary: false });
      onNewRoom();
      setPending(false);
      setStreaming(true);
    };
    const ctrl = new AbortController();
    abort.current = ctrl;
    try {
      const res = await fetch("/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          systemPrompt: mode === "patch" ? prompts.patch : prompts.full,
          prompt: mode === "patch" ? `The room's current program:\n${base}\n\nThe user's request: ${request}` : request,
          session: roomTraceSession(),
        }),
        signal: ctrl.signal,
      });
      if (!res.ok || !res.body) {
        throw new Error(failureMessage(res.status, await res.text().catch(() => "")));
      }
      useRequest.getState().setReply(res.headers.get(SPAN_HEADER));
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let acc = "";
      let closed = -1; // where the last finished statement ends: merge only when another closes
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        acc += dec.decode(value, { stream: true });
        // Models sometimes wrap the program in a code fence; drop it.
        program = acc.replace(/^\s*```[\w-]*\n?/i, "").replace(/```\s*$/, "");
        // A room for a link: its own stickies never reach the Board.
        if (!opts.stickies) program = withoutStickies(program);
        // A new room's statements only count once it's on screen; they only change when a line closes.
        const lines = program.lastIndexOf("\n");
        if ((mode === "patch" || swapped) && lines !== liveLines) {
          liveLines = lines;
          setLiveStream(live, completeStatements(program, true));
        }
        if (mode === "patch") {
          setPatch({ base: base!, text: program, streaming: true });
          const last = program.lastIndexOf("\n");
          if (last === closed) continue;
          closed = last;
          if (isNewRoom(base!, program)) {
            mode = "new"; // a different place: a whole new room
            setPatch(null);
          }
        }
        if (mode === "patch") {
          // A whole room over a painted one isn't known for new until its Painted line: hold until it's decided.
          if (!placeUndecided(base!, program)) setText(mergePatch(base!, program, true));
        } else {
          // Swap rooms once the new Scene statement (and a painted room's Still) is complete.
          if (!swapped && sceneReady(program)) {
            void preloadRoom(program);
            swapIn();
          }
          if (swapped) setText(program);
        }
      }
      setLiveStream(live, completeStatements(program, false));
      let final = program;
      let outcome: RequestOutcome;
      if (mode === "patch") {
        final = mergePatch(base!, program, false);
        setText(final);
        setPatch({ base: base!, text: program, streaming: false });
        outcome = { kind: "patch", names: patchNames(base!, program) };
      } else {
        swapIn();
        setText(program);
        outcome = { kind: "new-room" };
      }
      const g = delivery.store.getState().generation?.id ?? generation;
      // A Room link's room is someone else's: "Continue your room" stays the student's own.
      // Saved with the paint edits: a Still painted while the room was still streaming has its id
      // already, and nothing writes it back again.
      liveRoom.current = opts.save
        ? { title: roomTitle(final) ?? prompt.slice(0, 120), prompt, program: withPaintEdits(final), generation: g }
        : null;
      if (liveRoom.current) saveRoom({ ...liveRoom.current, ...delivery.ledgerInGeneration(), vibe: vibeStore.getState().hand });
      return outcome;
    } catch (e) {
      // A cancel (leaving the room, picking a scene) already reset everything.
      if ((e as Error).name === "AbortError") return swapped ? { kind: "new-room" } : { kind: "failed" };
      setError((e as Error).message);
      if (swapped) return { kind: "new-room" };
      if (mode === "patch" && base) {
        // The statements that arrived are already in the room (and any stickies
        // they delivered are on the board): keep them, so the two agree.
        const applied = mergePatch(base, program, true);
        if (applied !== mergePatch(base, "", false)) {
          setText(applied);
          setPatch({ base, text: completePrefix(program), streaming: false });
          const g = delivery.store.getState().generation?.id ?? generation;
          liveRoom.current = opts.save
            ? { title: roomTitle(applied) ?? prompt.slice(0, 120), prompt, program: withPaintEdits(applied), generation: g }
            : null;
          if (liveRoom.current) saveRoom({ ...liveRoom.current, ...delivery.ledgerInGeneration(), vibe: vibeStore.getState().hand });
          return { kind: "patch", names: patchNames(base, completePrefix(program)) };
        }
        setText(base);
        setPatch(null);
      }
      return { kind: "failed", error: (e as Error).message };
    } finally {
      if (abort.current === ctrl) abort.current = null;
      setPending(false);
      setStreaming(false);
    }
  };

  // A painted Still's id (or a failed look change's Still put back) reaches the program on screen and the saved room.
  useEffect(
    () =>
      usePaintStore.subscribe((st, prev) => {
        if (st.ids === prev.ids && st.restore === prev.restore) return;
        setRawText((t) => withPaintEdits(t));
        const r = liveRoom.current;
        if (!r) return;
        const program = withPaintEdits(r.program);
        if (program === r.program) return;
        liveRoom.current = { ...r, program };
        const saved = loadRoom();
        // Only the room it belongs to: "Continue your room" may be another one by now.
        if (saved && saved.generation === r.generation) saveRoom({ ...saved, program });
      }),
    [],
  );

  // Keep the saved room's delivery ledger current as its stickies land.
  useEffect(
    () =>
      delivery.store.subscribe((d) => {
        const r = liveRoom.current;
        if (!r || d.generation?.id !== r.generation) return;
        saveRoom({ ...r, ...delivery.ledgerInGeneration(), vibe: vibeStore.getState().hand });
      }),
    [],
  );

  useEffect(() => halt, []);
  useDeliveryFeed(text, streaming);
  return { text, patch, roomKey, streaming, pending, busy: pending || streaming, error, replay, resume, generate, clear };
}

// --- The window mask, made visible ---

/** Place an <img> of the Still where the canvas drew it (object-cover, centred, before the first frame). */
function stillImagePlacement(r: StillRect | null) {
  return r ? { left: r.x, top: r.y, width: r.w, height: r.h } : undefined;
}

function MaskPeek() {
  const scene = useRoomStore((s) => s.scene);
  const frame = useStillRect();
  if (!scene) return null;
  const pink = "#ff3dbd";
  return (
    <div className="pointer-events-none absolute inset-0 z-30">
      {scene.view ? (
        // Two-layer room: the room PNG's see-through glass is the mask.
        <>
          <div className="absolute inset-0" style={{ background: pink, opacity: 0.85 }} />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={scene.still} alt="" className="absolute inset-0 h-full w-full object-cover" style={stillImagePlacement(frame)} />
        </>
      ) : scene.mask ? (
        // Single image: white on the mask is glass.
        <div
          className="absolute inset-0"
          style={{
            background: pink,
            opacity: 0.7,
            maskImage: `url("${scene.mask}")`,
            WebkitMaskImage: `url("${scene.mask}")`,
            maskMode: "luminance",
            ...stillMaskPlacement(frame),
            maskRepeat: "no-repeat",
            WebkitMaskRepeat: "no-repeat",
          }}
        />
      ) : null}
      <div className="absolute left-1/2 top-16 -translate-x-1/2 rounded-full bg-black/60 px-4 py-1.5 text-center text-xs text-amber-50 backdrop-blur">
        The <b style={{ color: pink }}>pink</b> is the window mask: rain and snow are only drawn there, so it never rains indoors.
      </div>
    </div>
  );
}

// --- The top bar ---

const pill = (on: boolean) =>
  `inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 phone:px-2.5 text-xs backdrop-blur phone:backdrop-blur-none transition pointer-coarse:min-h-11 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-200 ${on ? "bg-amber-300 font-semibold text-stone-900" : "bg-black/45 text-amber-100/85 hover:bg-black/65 phone:bg-black/65"}`;

/** Open the request slip for writing (the header's "Change the room"). */
function editRequest() {
  const v = boardStore.getState().stickies.find((x) => x.kind === "vibe");
  if (v) boardStore.getState().setEditing(v.id);
}

/** Put words on the request slip and open it, to send from there (a place search that matched nothing). */
function toSlip(text: string) {
  boardStore.getState().setVibeText(text);
  editRequest();
}

interface RoomHeaderProps {
  /** The quick scene playing, if the room is one: the place pill names it. */
  currentScene: string | null;
  /** That scene has been changed from the slip. */
  sceneChanged: boolean;
  /** A room is building: the place picker waits. */
  busy: boolean;
  onHome: () => void;
  onPlayScene: (id: string) => void;
  /** Open the Planning pad over the room. */
  onPlan: () => void;
  showMask: boolean;
  onToggleMask: () => void;
  recipeOpen: boolean;
  recipeToggle: RefObject<HTMLButtonElement | null>;
  onToggleRecipe: () => void;
  /** The room's name, for the Room link a friend gets. */
  title: string;
}

/** Top bar: home, where you are (and every other place), and the room's panels; the upvote note, the Tip jar and Share hang under its right end. */
function RoomHeader({
  title,
  currentScene,
  sceneChanged,
  busy,
  onHome,
  onPlayScene,
  onPlan,
  showMask,
  onToggleMask,
  recipeOpen,
  recipeToggle,
  onToggleRecipe,
}: RoomHeaderProps) {
  return (
    <header
      data-keep-clear
      data-bar
      className="absolute inset-x-0 top-0 z-50 flex flex-wrap items-center gap-2 p-3 phone:flex-nowrap phone:gap-1.5"
    >
      <button
        onClick={onHome}
        className="mr-1 shrink-0 font-script text-2xl leading-none text-amber-50 drop-shadow phone:mr-0 phone:text-xl"
      >
        Cozytopia
      </button>
      <PlacePicker
        scenes={RECORDED_SCENES}
        currentId={currentScene}
        changed={sceneChanged}
        onPick={onPlayScene}
        onToSlip={toSlip}
        busy={busy}
        className={pill(false)}
      />
      <div className="ml-auto flex shrink-0 flex-wrap gap-1.5 phone:flex-nowrap phone:gap-1">
        {/* On a phone the folded slip is this button, one tap away; the room's recipe takes its place. */}
        <button onClick={editRequest} className={`${pill(false)} phone:hidden`}>
          <PencilIcon />
          <span className="pill-word">Change the room</span>
        </button>
        <button onClick={onPlan} className={pill(false)}>
          <PlanIcon />
          <span className="pill-word">Plan again</span>
        </button>
        <AddStickyMenu className={pill(false)} />
        <TrashMenu className={pill(false)} />
        {/* Where the weather shows through: a desktop peek, like How it's built. */}
        <button onClick={onToggleMask} aria-pressed={showMask} className={`${pill(showMask)} phone:hidden`}>
          <WindowIcon />
          Windows
        </button>
        <RecipeToggle open={recipeOpen} buttonRef={recipeToggle} className={pill(false)} onToggle={onToggleRecipe} />
      </div>
      {/* The pinned notes hang side by side; an open one pushes its neighbour left. */}
      <div className="pinned-notes pointer-events-none absolute right-4 top-full flex items-start gap-2">
        <UpvoteNote />
        <TipJar />
        <ShareTab title={title} />
      </div>
    </header>
  );
}

// --- The room on screen ---

type Program = ReturnType<typeof useProgram>;

/** Before a program arrives: what's being set up, or where to start. */
function EmptyStage({ program, opening }: { program: Program; opening: string | null }) {
  if (program.error) return null;
  if (!program.streaming) return <>Pick a place above, or write on the slip.</>;
  return (
    <span role="status" className="motion-safe:animate-pulse">
      {opening ? `Setting up ${opening}…` : "The AI is thinking up your room…"}
    </span>
  );
}

interface RoomViewProps {
  program: Program;
  /** The place being set up, while its replay starts. */
  opening: string | null;
  currentScene: string | null;
  sceneChanged: boolean;
  /** The Planning pad is open over the room. */
  planning: boolean;
  onHome: () => void;
  onPlayScene: (id: string) => void;
  onPlan: () => void;
  onLeavePlanning: () => void;
  onPlanBuilt: (b: BuiltPlan) => void;
  /** The landing bar's ▶ Start the music: the gesture that starts audio. */
  onStartMusic: () => void;
}

/** Right after a plan lands, the request slip and the band's suggestions wait until the wall is touched. */
function QuietWall() {
  const on = useStore(quietWall, (s) => s.on);
  return on ? <style>{`.request-slip, [data-radio-chips] { opacity: 0; pointer-events: none; transition: opacity .4s; }`}</style> : null;
}

/** In a room: the program, the Board, the top bar, the recipe and the Radio. */
function RoomView({
  program,
  opening,
  currentScene,
  sceneChanged,
  planning,
  onHome,
  onPlayScene,
  onPlan,
  onLeavePlanning,
  onPlanBuilt,
  onStartMusic,
}: RoomViewProps) {
  const [showMask, setShowMask] = useState(false);
  /** The recipe drawer: closed by default; `?judge=1` or the header's toggle opens it, remembered per browser. */
  const [recipeOpen, setRecipeOpen] = useRecipeOpen();
  const recipeToggle = useRef<HTMLButtonElement>(null);
  const radioMounted = useRadio((r) => r.mounted > 0);
  // The Weekly reset's "Plan again" opens the same Planning pad as the header's.
  const openPlanning = useEffectEvent(() => onPlan());
  useEffect(() => {
    setPlanAgainHandler(() => openPlanning());
    return () => setPlanAgainHandler(null);
  }, []);
  return (
    <main className="cozy-room relative h-dvh w-screen overflow-clip bg-[#120e0b] text-amber-50">
      <style>{STICKY_CSS + ADD_MENU_CSS + PAPER_MENU_CSS + TRASH_CSS + PILL_CSS + PINNED_CSS}</style>
      <QuietWall />
      <KeepAwake />
      <Dock />
      {program.text ? (
        <Renderer
          key={program.roomKey}
          response={program.text}
          library={roomLibrary}
          isStreaming={program.streaming}
          // A Radio suggestion chip: sent like a request written on the slip.
          onAction={(e) => {
            const text = requestFromAction(e);
            if (text) sendRequest(text);
          }}
        />
      ) : (
        <div className="absolute inset-0 flex items-center justify-center text-sm text-amber-100/80">
          <EmptyStage program={program} opening={opening} />
        </div>
      )}

      <PaintVeil />
      {showMask ? <MaskPeek /> : null}
      {/* Under the Board: a click on a lamp or a cup flips it; a sticky over one wins. */}
      <RoomTouch />
      <Board />

      <RoomHeader
        title={roomTitle(program.text) ?? "Your room"}
        currentScene={currentScene}
        sceneChanged={sceneChanged}
        busy={program.busy}
        onHome={onHome}
        onPlayScene={onPlayScene}
        onPlan={onPlan}
        showMask={showMask}
        onToggleMask={() => setShowMask((v) => !v)}
        recipeOpen={recipeOpen}
        recipeToggle={recipeToggle}
        onToggleRecipe={() => {
          setRecipeOpen(!recipeOpen);
          if (!recipeOpen) focusRecipe();
        }}
      />

      {/* How it's built: the tape beside the slip, and the recipe drawer. */}
      <Recipe
        text={program.text}
        streaming={program.streaming}
        patch={program.patch}
        roomKey={program.roomKey}
        open={recipeOpen}
        onOpen={() => setRecipeOpen(true)}
        onClose={() => setRecipeOpen(false)}
        toggleRef={recipeToggle}
      />

      {/* The Radio: the program draws its own (with suggestions); otherwise a plain one. */}
      {radioMounted ? null : <RadioPanel />}

      {/* A setup link or Room link just opened: what happened, the music, and Undo. */}
      <LandingBar title={roomTitle(program.text) ?? "Your room"} onStartMusic={onStartMusic} />

      {planning ? <PlanningPad inRoom onLeave={onLeavePlanning} onBuilt={onPlanBuilt} /> : null}
    </main>
  );
}

// --- The request slip's side of the page ---

/** The request slip shows the build: Building… while a room streams in, then Built (or Retry if the request didn't get through). */
function useSlipStatus(program: Program, lastPrompt: RefObject<string>) {
  const empty = program.text === "";
  useEffect(() => {
    const set = useRequest.getState().setStatus;
    if (program.busy) set({ kind: "building" });
    else if (program.error) set({ kind: "error", message: program.error, prompt: lastPrompt.current });
    else if (!empty) set({ kind: "built", at: now() });
    else set({ kind: "idle" });
  }, [program.busy, program.error, empty, lastPrompt]);
}

/** Sending from the slip (Enter or its stamp) and its "Undo room change" reach the page's latest handlers. */
function useSlipHandlers(onSend: (text: string) => void, onUndoRoom: () => void) {
  const send = useEffectEvent(onSend);
  const undo = useEffectEvent(onUndoRoom);
  useEffect(() => {
    setRequestSender((text) => send(text));
    setUndoRoomHandler(() => undo());
    return () => {
      setRequestSender(null);
      setUndoRoomHandler(null);
    };
  }, []);
}

// --- The page ---

/**
 * Whether this moment comes from a click or a key (browsers only start audio
 * then). A page opened from a link has none; browsers without the API are taken at their word.
 */
const hasGesture = () => (typeof navigator === "undefined" ? false : (navigator.userActivation?.isActive ?? true));

/** What starts as the page opens, in this order: each quick scene's weather, the Board, then the Vibe's link to the slip. */
function usePageStartup() {
  // Each quick scene is its city right now: look up their weather as the page opens.
  useEffect(() => prefetchQuickWeather(RECORDED_SCENES.map((s) => s.id)), []);
  // Read after mount: storage isn't there during server rendering. The Board
  // loads first, so the lobby's writes (the Vibe text) aren't overwritten.
  useEffect(startBoardSync, []);
  // After the Board: the Vibe's hand settings are kept on the request slip.
  useEffect(startVibeBridge, []);
  useEffect(startSetlistBridge, []);
  useEffect(preloadLater, []);
}

/**
 * The room on screen and every way it changes: a quick scene, a request on the
 * slip (and its Undo), Continue your room, a link's program, and going home.
 * Also whether you're in a room at all, and what the lobby offers to go back to.
 */
function useRoomOnScreen(program: Program) {
  const [entered, setEntered] = useState(false);
  /** The quick scene on screen, if the room is one (a live room isn't), and whether the slip has changed it. */
  const [currentScene, setCurrentScene] = useState<string | null>(null);
  const [sceneChanged, setSceneChanged] = useState(false);
  /** The place being set up, while its replay starts (the empty stage names it). */
  const [opening, setOpening] = useState<string | null>(null);
  /** The quick scene you came home from, to go back to from the lobby. */
  const [lastScene, setLastScene] = useState<string | null>(null);
  const [saved, setSaved] = useState<SavedRoom | null>(null);
  useEffect(() => {
    const t = setTimeout(() => setSaved(loadRoom()));
    return () => clearTimeout(t);
  }, []);

  const { setCurrentRoom, remember, leaveRoom, takeBack } = useRoomHistory();
  useUndoShortcut();

  /** A room's place: the quick scene it is (null for a live room), as yet unchanged, and nothing being set up. */
  const showScene = (scene: string | null, settingUp: string | null = null) => {
    setCurrentScene(scene);
    setSceneChanged(false);
    setOpening(settingUp);
  };

  /**
   * The click that starts audio (browsers need a user gesture). A new room also ends a pause; a Patch doesn't.
   * With no gesture behind it (a link opened the room), a running engine still
   * hears the cause, and if nothing ends up playing the ▶ Start the music button is offered.
   */
  const ensureAudio = async (cause: AudioCause) => {
    setEntered(true);
    // The Setlist isn't touched here: each way into a room starts it afresh once the room is
    // really on screen (a request may yet turn out a Patch, or fail), and a Patch says itself
    // whether it changed the music.
    if (!hasGesture()) {
      const e = getEngine();
      if (e) noteAudioCause(cause);
      const st = e?.getState();
      landingStore.setState({ silent: !(st?.playing && !st.paused) });
      return;
    }
    landingStore.setState({ silent: false });
    const e = await startAudio();
    if (!e.getState().playing) await e.start();
    noteAudioCause(cause);
  };

  /**
   * `ambienceOnly`: the scene's room, weather and band, without its stickies (a Planning
   * session's room, whose System hasn't landed yet). Over a System already on the Board,
   * a scene is always ambience only. `onStart`: runs once its Room has started (a Room link's stickies land then).
   */
  const playScene = async (
    id: string,
    ambienceOnly = false,
    { force = false, onStart }: { force?: boolean; onStart?: () => void } = {},
  ) => {
    const s = RECORDED_SCENES.find((x) => x.id === id)!;
    // `force`: a link takes over whatever was building (its `busy` is this render's, already stale).
    if (program.busy && !force) return;
    leaveRoom();
    // The room it leaves asks for no more Songs while this one loads.
    setlistAwaitRoom();
    // Audio starts inside the click; the city's weather is usually in already (looked up as the page opened).
    const audio = ensureAudio("new-room");
    const got = await sceneNow(s);
    const now = {
      ...got,
      program: ambienceOnly ? withoutStickies(got.program) : sceneProgramOver(got.program, boardStore.getState().stickies),
    };
    setCurrentRoom({ kind: "saved", title: now.title, program: now.program, scene: s.id });
    setRoomWords(now.title);
    showScene(s.id, placeName(s));
    // A saved room: the slip names it, and keeps your own last request.
    useRequest.getState().setSaved(now.title);
    await audio;
    setlistNewRoom();
    program.replay(now.program, s.id, onStart);
  };

  const lastPrompt = useRef("");
  /** Why the last request failed, for the in-page API's answer. */
  const lastFailure = useRef<string | null>(null);
  useSlipStatus(program, lastPrompt);

  /**
   * A request written on the slip: it patches the room on screen, or builds a new one.
   * `link`: a room a link describes in words. It's always a new room, built
   * without the Board (the model never sees it, and the room's own stickies
   * stay out). `own`: the student's own room (a setup link), so it becomes
   * "Continue your room" and the Vibe sticky takes its words; a friend's Room
   * link changes neither.
   */
  const buildLive = async (
    prompt: string,
    { link = false, own = true, onStart }: { link?: boolean; own?: boolean; onStart?: () => void } = {},
  ): Promise<RequestOutcome["kind"] | "busy"> => {
    if (program.busy && !link) return "busy";
    lastPrompt.current = prompt;
    setOpening(null);
    // The model sees the board (ids it may rewrite) and the room's settings
    // before the room changes.
    const v = vibeStore.getState();
    const cups = Object.keys(useRoomStore.getState().scene?.props ?? {});
    // With a finished room on screen, the request patches it.
    const base = !link && program.text && !program.streaming ? program.text : null;
    // A painted room's Still, as the Room model sees a bundled one in its list: its words, Lamps and cup.
    const painted = base ? paintedIn(base) : null;
    const scene = useRoomStore.getState().scene;
    const stillLine =
      painted && scene ? `\n${paintedContext(painted, { lamps: scene.marks, props: scene.props }, sceneTimezone(base!))}` : "";
    const settings = vibeContext(currentSettings(), v.hand, cups) + stillLine;
    const request = link ? `${prompt}\n\n${settings}` : `${prompt}\n\n${boardContext()}\n\n${settings}`;
    // Remember this room, so the change can be undone.
    const left = remember();
    const before = useRequest.getState().saved;
    useRequest.getState().setSaved(null);
    // The Vibe sticky says what the room is; a friend's room leaves yours as it was.
    if (own) boardStore.getState().setVibeText(prompt);
    await ensureAudio(base ? "patch" : "new-room");
    const outcome = await program.generate(prompt, request, base, { stickies: !link, save: own }, () => {
      // A whole new room isn't the quick scene any more.
      setCurrentScene(null);
      setSceneChanged(false);
      vibeStore.getState().applyChange({ kind: "new-room" });
      // The request became a whole new room: that brings the sound back.
      noteAudioCause("new-room");
      // Only now is the request the room (a Patch or a failure leaves the room's own words).
      setRoomWords(prompt);
      setlistNewRoom();
      onStart?.();
    });
    lastFailure.current = outcome.kind === "failed" ? (outcome.error ?? null) : null;
    if (outcome.kind === "failed") {
      // It never reached the room: the old room is still here, with your settings.
      if (left) takeBack();
      useRequest.getState().setSaved(before);
      return "failed";
    }
    // A Patch changes only what it names; your other hand settings stay.
    if (outcome.kind === "patch") {
      vibeStore.getState().applyChange({ kind: "patch", names: outcome.names });
      setlistPatched(outcome.names);
      setSceneChanged(true);
    }
    const room = own ? loadRoom() : null;
    if (own) setSaved(room);
    if (room)
      setCurrentRoom({ kind: "live", title: room.title, program: room.program, generation: room.generation, delivered: room.delivered });
    return outcome.kind;
  };

  /** Go back to the room you left, with its settings and its request slip. */
  const undoRoom = () => {
    if (program.busy) return;
    const prev = takeBack();
    if (!prev) return;
    useRequest.getState().setUndoRoom(null);
    useRequest.getState().setSaved(prev.saved);
    boardStore.getState().setVibeText(prev.slipText);
    setCurrentRoom({
      kind: prev.kind,
      title: prev.title,
      program: prev.program,
      generation: prev.generation,
      delivered: prev.delivered,
      scene: prev.scene,
    });
    showScene(prev.kind === "saved" ? (prev.scene ?? null) : null);
    if (prev.kind === "live" && prev.generation) {
      program.resume({
        v: 1,
        title: prev.title,
        prompt: prev.slipText,
        program: prev.program,
        generation: prev.generation,
        delivered: prev.delivered ?? [],
        vibe: prev.hand,
        savedAt: now(),
      });
    } else {
      program.replay(prev.program, prev.scene);
    }
    vibeStore.getState().replaceHand(prev.hand);
    // Going back to a room is a room change too: it ends a pause.
    noteAudioCause("new-room");
    setRoomWords(prev.title);
    setlistNewRoom();
  };

  useSlipHandlers((text) => void buildLive(text), undoRoom);

  const continueRoom = async (room: SavedRoom) => {
    useRequest.getState().setSaved(null);
    setRoomWords(room.prompt || room.title);
    setCurrentRoom({ kind: "live", title: room.title, program: room.program, generation: room.generation, delivered: room.delivered });
    const hand = sanitizeHand(room.vibe);
    if (!isEmptyHand(hand)) vibeStore.getState().replaceHand(hand);
    showScene(null);
    await ensureAudio("new-room");
    setlistNewRoom();
    program.resume(room);
  };

  /**
   * A room program from a link: rendered whole, with no stickies of its own.
   * `keep`: it becomes "Continue your room" (a setup link is the student's own
   * room); a Room link's room is someone else's, so the student's stays.
   */
  const openProgram = (text: string, keep: boolean, onStart?: () => void) => {
    leaveRoom();
    const room = {
      title: roomTitle(text) ?? "Your room",
      prompt: "",
      program: text,
      generation: newGenerationId(),
      delivered: [],
      vibe: null,
    };
    setRoomWords(room.title);
    if (keep) {
      saveRoom(room);
      setSaved(loadRoom());
    }
    useRequest.getState().setSaved(null);
    setCurrentRoom({ kind: "live", title: room.title, program: room.program, generation: room.generation, delivered: [] });
    showScene(null);
    void ensureAudio("new-room");
    setlistNewRoom();
    program.resume({ ...room, v: 1, savedAt: now() }, onStart);
  };

  /** Back to the lobby. An unchanged quick scene is offered again there (a changed one is the saved room). */
  const goHome = () => {
    forgetOpeningLink();
    setLastScene(currentScene && !sceneChanged ? currentScene : null);
    program.clear();
    setlistLeftRoom();
    setEntered(false);
  };

  return {
    entered,
    currentScene,
    sceneChanged,
    opening,
    lastScene,
    saved,
    lastFailure,
    ensureAudio,
    playScene,
    buildLive,
    continueRoom,
    openProgram,
    goHome,
  };
}

type RoomOnScreen = ReturnType<typeof useRoomOnScreen>;

/**
 * Rooms that arrive from outside the page: a Snapshot link as it opens, and the
 * in-page API (`window.cozytopia`) the student's AI drives. Both borrow the
 * room's own ways in (a place, a program, a request on the slip).
 */
function useLinkLanding(program: Program, room: RoomOnScreen, planning: boolean, closePlanning: () => void) {
  /**
   * Open a Snapshot from a link: straight into the room, no Welcome pad and no
   * sound until the bar's ▶ is tapped. A `board` replaces the Board, a `system`
   * lands like a Planning session, a Room link changes the Room and adds its
   * own stickies (never taking any away).
   * `byApi`: the student's AI opened it through `window.cozytopia`. The bar says
   * so, and a room that's already on screen is left playing (only the Board and
   * settings change), so a small edit doesn't restart the music.
   */
  const openSnapshot = (o: Opened, { byApi = false } = {}) => {
    if (program.busy) program.clear();
    closePlanning();
    const fallback = RECORDED_SCENES[0]!;
    const before = beforeCount();
    // Built against the Board on the wall now, so its countdowns and open to-dos come along.
    const planned = o.system ? planFor(o.system.plan, o.system.level, o.roughDay) : null;
    if (o.board) landBoard(o.board, o.roughDay);
    // Liked Songs a whole Snapshot carried join this browser's (a Room link never brings any).
    if (o.liked && !o.roomOnly) setlist.addLiked(o.liked);
    const bar: Bar = o.roomOnly
      ? { kind: "room", before: 0, newer: o.newer, planDropped: o.planDropped }
      : { kind: "plan", how: o.board ? "board" : "system", before };
    if (o.fellBack) bar.fellBackTo = placeName(fallback);
    if (byApi) bar.byApi = true;
    showBar(bar);
    // Over a plan, or with a Room link's own stickies, the scene's sample stickies stay out.
    const ambienceOnly = withoutSceneSamples(o);
    const withVibe = () => {
      if (!isEmptyHand(o.vibe)) vibeStore.getState().replaceHand(o.vibe);
      if (o.look !== null) vibeStore.getState().setLook(o.look);
    };
    const r = o.room;
    const onScreen =
      byApi &&
      room.entered &&
      ((r.kind === "scene" && room.currentScene === r.id && !room.sceneChanged) ||
        (r.kind === "program" && program.text !== "" && r.program === program.text));
    // A Room link's own stickies join the Board in its Room: at once if it's on screen, else as it starts.
    // A start that's cancelled (Home, another room) takes them with it, so they never land in another Room.
    const stickies = o.stickies;
    const onStart = stickies ? () => boardStore.getState().arrive(stickies) : undefined;
    if (onScreen) {
      onStart?.();
      withVibe();
    } else if (r.kind === "scene") {
      void room.playScene(r.id, ambienceOnly, { force: true, onStart });
      withVibe();
    } else if (r.kind === "program") {
      room.openProgram(r.program, !o.roomOnly, onStart);
      withVibe();
    } else {
      void room.buildLive(r.prompt, { link: true, own: !o.roomOnly, onStart }).then((kind) => {
        if (kind === "new-room" || kind === "patch") return withVibe();
        void room.playScene(fallback.id, ambienceOnly, { force: true, onStart });
        withVibe();
        landingStore.setState((l) => (l.bar ? { bar: { ...l.bar, fellBackTo: placeName(fallback) } } : l));
      });
    }
    // Undo is kept at once; the System itself lands once the room's chrome is on screen, so it lands clear of it.
    if (planned) landPlan(planned, o.roughDay, 600);
  };

  // The in-page API (`window.cozytopia`) borrows the page's own ways in: a link's landing and the slip.
  const apiBusy = useEffectEvent((): string | null => {
    if (program.busy) return "a room is being built";
    if (planning) return "the Planning pad is open";
    if (boardStore.getState().editing) return "the student is writing in a sticky";
    return null;
  });
  const apiOpen = useEffectEvent((o: Opened) => openSnapshot(o, { byApi: true }));
  const apiRequest = useEffectEvent(async (text: string) => {
    useRequest.setState({ fromAi: text });
    const outcome = await room.buildLive(text);
    return { outcome, error: outcome === "failed" ? room.lastFailure.current : null };
  });
  useEffect(() => {
    setPageHandlers({
      sceneIds: RECORDED_SCENES.map((s) => s.id),
      busy: () => apiBusy(),
      open: (o) => apiOpen(o),
      request: (t) => apiRequest(t),
    });
    return () => setPageHandlers(null);
  }, []);

  useShareLinks({
    sceneIds: RECORDED_SCENES.map((s) => s.id),
    onOpen: openSnapshot,
    // Share writes the room on screen: the quick scene by id while it's unchanged, else its program.
    source: () => ({ scene: room.currentScene && !room.sceneChanged ? room.currentScene : null, program: program.text }),
  });
}

/** The page: the lobby, the Planning pad, or a room. */
export function CozytopiaClient({ rooms }: { rooms: RoomEntry[] }) {
  const prompts = useMemo(
    () => ({ full: roomLibrary.prompt(roomPromptOptions(rooms)), patch: roomLibrary.prompt(patchPromptOptions(rooms)) }),
    [rooms],
  );
  const program = useProgram(prompts);
  /** The Planning pad is open: over the lobby, or over the room ("Plan again"). */
  const [planning, setPlanning] = useState(false);
  // Opened once its code is here (it usually is, fetched while idle), so the Lobby never gives way to a blank page.
  const openPlanning = () =>
    void loadPlanningPad().then(
      () => setPlanning(true),
      () => setPlanning(true),
    );
  usePageStartup();
  const room = useRoomOnScreen(program);

  // Registered before the first Scene mounts, so designer rooms resolve.
  useMemo(() => registerRooms(rooms), [rooms]);

  /** The Planning session is done: go to its room (or stay), then land the System. */
  const planBuilt = (b: BuiltPlan) => {
    setPlanning(false);
    if (b.rough) setRoughDay(true);
    // The room and its sound start on their own time (a browser can hold audio back);
    // the plan never waits for them.
    if (b.sceneId) void room.playScene(b.sceneId, true);
    else void room.ensureAudio("patch");
    // Once the room's chrome is on screen, so the System lands clear of it.
    setTimeout(() => landSystem(b.planned), 600);
  };

  // After the Board has loaded (above), so a link's Undo keeps the Board that was really there.
  useLinkLanding(program, room, planning, () => setPlanning(false));

  if (room.entered) {
    return (
      <RoomView
        program={program}
        opening={room.opening}
        currentScene={room.currentScene}
        sceneChanged={room.sceneChanged}
        planning={planning}
        onHome={room.goHome}
        onPlayScene={(id) => void room.playScene(id)}
        onPlan={openPlanning}
        onLeavePlanning={() => setPlanning(false)}
        onPlanBuilt={(b) => void planBuilt(b)}
        onStartMusic={() => void room.ensureAudio("new-room")}
      />
    );
  }

  if (planning) {
    return (
      <PlanningPad
        inRoom={false}
        still="/welcome/kyiv-study-alcove.jpg"
        onLeave={() => setPlanning(false)}
        onBuilt={(b) => void planBuilt(b)}
      />
    );
  }

  return (
    <Lobby
      onPlan={openPlanning}
      saved={room.saved}
      lastScene={room.lastScene}
      busy={program.busy}
      onContinue={(r) => void room.continueRoom(r)}
      onPlayScene={(id) => void room.playScene(id)}
      onBuildLive={(p) => void room.buildLive(p)}
    />
  );
}
