"use client";

/**
 * The lobby: the Welcome pad shown before you enter a room. Get organized,
 * find a place (or jump to a region) or continue your last room from the
 * first sticky, pick one from the region stickies, read how it's built, or
 * describe your own.
 */

import { useState } from "react";
import type { PaperColor } from "@/room/paper";
import type { SavedRoom } from "@/room/session";
import { PAPER_FOCUS, PlaceButton, PlaceFinder, ScrollFade, TOUCH } from "./PlacePicker";
import { useSceneCard } from "./quickWeather";
import { placeGroups, placePages, type GroupId } from "./places";
import { RECORDED_SCENES, LIVE_IDEAS } from "@/room/scenes";
import { peelTo } from "@/room/peelTo";
import { WelcomePad, type PadSticky } from "./WelcomePad";
import { TIP_JAR_URL } from "@/room/TipJar";
import { DEMO_VIDEO_URL, OPENUI_URL, REPO_URL, SOUND_CREDITS, THESYS_URL } from "@/room/credits";
import { ENTRY_URL, upvoteWords } from "@/room/upvote";
import { useVotingClock } from "@/room/UpvoteNote";
import { FireUpvote } from "./FireUpvote";

const FEATURES = [
  ["🗂️", "The plan", "Each question is a program too: the next question and the plan so far."],
  ["✨", "OpenUI Lang", "The AI writes a tiny program, and each line turns into part of the room as it streams in."],
  ["🏠", "The room", "Light follows the time of day, lamps glow, and weather only falls past the glass."],
  ["🎷", "The music", "Lo-fi jazz made up live on the chords of a jazz song, over real rain, fire, wind and vinyl."],
  ["📝", "Stickies", "Notes in markdown land on the wall, and you can write your own."],
  ["🤖", "Your AI", "window.cozytopia and /agents let any AI read and change your room."],
] as const;

const ROW = `flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left ring-1 ring-black/10 transition hover:bg-black/5 ${PAPER_FOCUS}`;
/** The main door's row: inked, like the pinned notes' main button. */
const MAIN_ROW = `flex w-full items-center gap-2.5 rounded-md bg-stone-900/85 px-2 py-1.5 text-left text-amber-50 transition hover:bg-stone-900 ${PAPER_FOCUS}`;

interface LobbyProps {
  /** The last live room, if there is one to continue. */
  saved: SavedRoom | null;
  /** The quick scene you just came home from, if any: offered instead of the saved room. */
  lastScene: string | null;
  busy: boolean;
  onContinue: (room: SavedRoom) => void;
  onPlayScene: (id: string) => void;
  onBuildLive: (prompt: string) => void;
  /** Open the Planning pad ("Help me get organized"). */
  onPlan: () => void;
}

/** An inked link on paper. */
const LINK = `underline underline-offset-2 ${PAPER_FOCUS}`;

/** The pitch stickies between hello and the places: why it helps, then how it's built. */
const PITCH = ["pad-why", "pad-how"] as const;

/** Why it helps, in the student's words: each line one thing the app does for them, never a diagnosis. */
const WHY = [
  ["🗂️", "A plan that fits today.", "A few taps about what's due. You get today's must-dos as steps small enough to start, a countdown for each deadline, and big projects broken into pieces."],
  ["🌙", "Less on a rough day.", "Low on energy? Fewer questions and smaller steps. No red, no “overdue”, no streaks."],
  ["🌧️", "A room you want to sit down in.", "Rain on the window, a lamp, and a jazz band that keeps playing while you work."],
  ["🤖", "Your AI keeps it.", "No account. Copy your room and plan to Claude, ChatGPT or Gemini, and it hands them back."],
] as const;

/** Each region's sticky colour (hello is butter, how it's built mint, your own peach; Africa shares peach, its warm roofs). */
const REGION_PAPER: Record<GroupId, PaperColor> = { europe: "sky", africa: "peach", asia: "lavender", americas: "blush", elsewhere: "butter" };

export function Lobby({ saved, lastScene, busy, onContinue, onPlayScene, onBuildLive, onPlan }: LobbyProps) {
  const card = useSceneCard();
  const back = RECORDED_SCENES.find((s) => s.id === lastScene);
  // A sticky per region (a big region gets more than one), so a new city never pushes another off the paper.
  const pages = placePages(placeGroups(RECORDED_SCENES));
  /** Something is typed in the hello sticky's search: its intro folds away to make room for the matches. */
  const [searching, setSearching] = useState(false);
  /** Voting has closed: the hackathon link joins the hello sticky (the fiery button above the pad is gone). */
  const clock = useVotingClock();
  const closed = clock !== null && upvoteWords(clock).stage === "closed";
  const places: PadSticky[] = pages.map((g) => ({
    id: `pad-${g.id}-${g.page}`,
    color: REGION_PAPER[g.id],
    // A region's own pages are counted (the hello sticky's links and the named "next" do the wayfinding).
    label: g.pages > 1 ? `pick a place · ${g.page} of ${g.pages}` : "pick a place",
    name: g.page > 1 ? `more of ${g.title}` : g.title,
    body: (
      <>
        <h2 className="mb-2 text-balance font-serif text-2xl leading-tight">
          {g.title}
          {g.page > 1 ? <span className="text-lg opacity-80">, continued</span> : null}
        </h2>
        {/* Two columns; a sticky holds at most a page of places, so they fit (a very short screen scrolls, and says so). */}
        <ScrollFade className="-mx-1 grid grid-cols-2 content-start gap-1.5 px-1 pb-1 pt-0.5">
          {g.scenes.map((s) => (
            <PlaceButton key={s.id} scene={s} onPick={onPlayScene} />
          ))}
        </ScrollFade>
      </>
    ),
  }));
  /** Each region's first sticky, for the hello sticky's links (the pad's index: hello is 0). */
  const regionLinks = pages.flatMap((g, i) => (g.page === 1 ? [{ id: `pad-${g.id}-1`, index: i + 1 + PITCH.length, title: g.title }] : []));
  const why: PadSticky = {
    id: PITCH[0],
    color: "peach",
    label: "why it helps",
    name: "why it helps",
    body: (
      <>
        <h2 className="mb-2 font-serif text-2xl max-sm:mb-1 max-sm:text-xl">Why it helps</h2>
        <ul className="flex flex-col gap-2 text-[13px] leading-snug max-sm:gap-1.5">
          {WHY.map(([icon, title, text]) => (
            <li key={title}>
              <b>
                <span aria-hidden>{icon} </span>
                {title}
              </b>{" "}
              <span className="opacity-80">{text}</span>
            </li>
          ))}
        </ul>
        {/* The main door again, for anyone the pitch just won over. */}
        {/* Sized to its words, so it never peeks out from under the hello sticky's edge. */}
        <button onClick={onPlan} className={`${MAIN_ROW.replace("w-full ", "")} mt-auto shrink-0 self-start pr-4`}>
          <span aria-hidden className="text-2xl">
            🗂️
          </span>
          <span className="flex min-w-0 flex-col">
            <span className="text-sm font-semibold">Help me get organized</span>
            <span className="truncate text-xs opacity-90">A few quick questions, then a plan on your wall</span>
          </span>
        </button>
      </>
    ),
  };
  return (
    <WelcomePad
      still="/welcome/kyiv-study-alcove.jpg"
      above={<FireUpvote />}
      stickies={[
        {
          id: "pad-hello",
          color: "butter",
          label: "hello",
          name: "hello",
          body: (
            <>
              <h1 className="font-script text-5xl leading-none sm:text-6xl">Cozytopia</h1>
              {searching ? null : (
                <>
                  <p className="mt-2.5 text-[15px] leading-snug">A plan for your schoolwork, pinned to the wall of a cozy room that builds itself while you watch.</p>
                  {/* Sound, the demo and the code on one line: the judges' way in, without pushing the main door down. */}
                  <p className="mt-1.5 flex flex-wrap items-center gap-x-1.5 text-sm">
                    {/* On a phone after voting closes, the row makes room for the hackathon link instead of wrapping. */}
                    <span className={`opacity-75 ${closed ? "max-sm:hidden" : ""}`}>🎧 Sound on</span>
                    <span aria-hidden className={`opacity-50 ${closed ? "max-sm:hidden" : ""}`}>·</span>
                    {DEMO_VIDEO_URL ? (
                      <a href={DEMO_VIDEO_URL} target="_blank" rel="noopener noreferrer" className={LINK}>
                        ▶ {closed ? <span className="sm:hidden">Demo</span> : null}
                        <span className={closed ? "max-sm:hidden" : undefined}>3-minute demo</span>
                      </a>
                    ) : (
                      <span className="opacity-75">▶ Demo soon</span>
                    )}
                    <span aria-hidden className="opacity-50">·</span>
                    <a href={REPO_URL} target="_blank" rel="noopener noreferrer" className={LINK}>
                      <span className={closed ? "max-sm:hidden" : "max-[380px]:hidden"}>Code on </span>GitHub
                    </a>
                    {closed ? (
                      <span className="contents sm:hidden">
                        <span aria-hidden className="opacity-50">·</span>
                        <HackathonLink />
                      </span>
                    ) : null}
                  </p>
                  {closed ? (
                    <p className="mt-1 text-sm max-sm:hidden">
                      <HackathonLink />
                    </p>
                  ) : null}
                  {/* The main door, first: a plan on your wall. The places come after it. */}
                  <button onClick={onPlan} className={`${MAIN_ROW} mt-3 shrink-0`}>
                    <span aria-hidden className="text-2xl">
                      🗂️
                    </span>
                    <span className="flex min-w-0 flex-col">
                      <span className="text-sm font-semibold">Help me get organized</span>
                      <span className="truncate text-xs opacity-90">A few quick questions, then a plan on your wall</span>
                    </span>
                  </button>
                </>
              )}
              {/* On a phone it keeps its own height and the pad scrolls (WelcomePad), so nothing lands under "Continue your room". */}
              <div className="mt-3 flex min-h-0 flex-1 flex-col phone:flex-none">
                <p className="mb-1.5 text-sm font-semibold">Where to?</p>
                {/* Every match, best first; the list scrolls (and says so) when they outgrow the sticky. */}
                <PlaceFinder
                  scenes={RECORDED_SCENES}
                  busy={busy}
                  onPick={onPlayScene}
                  noMatch={{ label: (q) => `✨ Build a room from “${q}”`, run: onBuildLive }}
                  onSearching={setSearching}
                  idle={
                    <nav aria-label="Places by region" className="flex shrink-0 flex-wrap gap-1.5 pt-2">
                      {regionLinks.map((r) => (
                        <button
                          key={r.id}
                          type="button"
                          onClick={() => peelTo(r.index, r.id)}
                          className={`rounded-full bg-black/5 px-3 py-1 text-xs font-semibold ring-1 ring-black/10 transition hover:bg-black/10 ${PAPER_FOCUS} ${TOUCH}`}
                        >
                          {r.title} ↘
                        </button>
                      ))}
                    </nav>
                  }
                />
              </div>
              {/* The room you just left: a quick scene to go back to, else your saved room. */}
              {back ? (
                <button onClick={() => onPlayScene(back.id)} className={`${ROW} mt-3 shrink-0 bg-black/5`}>
                  <span aria-hidden className="text-2xl">
                    {card(back).emoji}
                  </span>
                  <span className="flex min-w-0 flex-col">
                    <span className="text-sm font-semibold">Back to {card(back).short}</span>
                    <span className="truncate text-xs opacity-80">{card(back).mood}</span>
                  </span>
                </button>
              ) : saved ? (
                <button onClick={() => onContinue(saved)} className={`${ROW} mt-3 shrink-0 bg-black/5`}>
                  <span aria-hidden className="text-2xl">
                    🏠
                  </span>
                  <span className="flex min-w-0 flex-col">
                    <span className="text-sm font-semibold">Continue your room</span>
                    <span className="truncate text-xs opacity-80">“{saved.title}”</span>
                  </span>
                </button>
              ) : null}
            </>
          ),
        },
        why,
        {
          id: PITCH[1],
          color: "mint",
          label: "how it's built",
          name: "how it's built",
          body: (
            <>
              <div className="mb-2 flex items-baseline justify-between gap-2 max-sm:mb-1">
                <h2 className="font-serif text-2xl max-sm:text-xl">How it&apos;s built</h2>
                {/* For judges and builders: the write-up and the code. */}
                <a href={REPO_URL} target="_blank" rel="noopener noreferrer" className={`${LINK} shrink-0 text-[12px] font-semibold`}>
                  Code and write-up ↗
                </a>
              </div>
              {/* A phone's sheet is shorter: smaller type and tighter rows keep the tip jar on the paper. */}
              <ul className="flex flex-col gap-1.5 text-[13px] leading-snug max-sm:gap-1 max-sm:text-[12px]">
                {FEATURES.map(([icon, title, text]) => (
                  <li key={title}>
                    <b>
                      {icon}{" "}
                      {title === "OpenUI Lang" ? (
                        <a href={OPENUI_URL} target="_blank" rel="noopener noreferrer" className={`underline underline-offset-2 ${PAPER_FOCUS}`}>
                          {title}
                        </a>
                      ) : (
                        title
                      )}
                      :
                    </b>{" "}
                    <span className="opacity-80">{text}</span>
                  </li>
                ))}
                {/* One line of thanks: OpenUI, and the people behind the free (CC0) recordings the sounds are cut from. */}
                <li>
                  <b>🙏 Thanks</b>{" "}
                  <span className="opacity-80">
                    to{" "}
                    <a href={THESYS_URL} target="_blank" rel="noopener noreferrer" className={`underline underline-offset-2 ${PAPER_FOCUS}`}>
                      Thesys
                    </a>{" "}
                    for{" "}
                    <a href={OPENUI_URL} target="_blank" rel="noopener noreferrer" className={`underline underline-offset-2 ${PAPER_FOCUS}`}>
                      OpenUI
                    </a>
                    , and for the free (CC0) sounds to{" "}
                    {SOUND_CREDITS.map(([who, href], i) => (
                      <span key={who}>
                        <a href={href} target="_blank" rel="noopener noreferrer" className={`underline underline-offset-2 ${PAPER_FOCUS}`}>
                          {who}
                        </a>
                        {i < SOUND_CREDITS.length - 2 ? ", " : i === SOUND_CREDITS.length - 2 ? " and " : "."}
                      </span>
                    ))}
                  </span>
                </li>
                <li>
                  <b>☕ Tip jar:</b>{" "}
                  <span className="opacity-80">
                    The AI runs on tokens I pay for myself. If Cozytopia helps you focus, you can{" "}
                    <a href={TIP_JAR_URL} target="_blank" rel="noopener noreferrer" className={`underline underline-offset-2 ${PAPER_FOCUS}`}>
                      chip in on Ko-fi
                    </a>{" "}
                    to keep it free. It goes to me, not a charity.
                  </span>
                </li>
              </ul>
            </>
          ),
        },
        ...places,
        {
          id: "pad-own",
          color: "peach",
          label: "your own",
          name: "your own room",
          body: (
            <>
              <h2 className="font-serif text-2xl">Make up your own room</h2>
              <p className="mb-3 mt-1 text-[13px] opacity-90">The AI picks the room, the weather, the music and writes the stickies.</p>
              <LiveBox onGo={onBuildLive} busy={busy} />
            </>
          ),
        },
      ]}
    />
  );
}

/** Cozytopia's Burn The Chat entry, looked back on once voting has closed. (While it's open, the fiery button above the pad asks instead.) */
function HackathonLink() {
  return (
    <a href={ENTRY_URL} target="_blank" rel="noopener noreferrer" className={`${LINK} font-semibold`}>
      Hackathon Project
    </a>
  );
}

/** The Welcome pad's last sticky: describe a room. Enter builds it, Shift+Enter starts a new line. */
function LiveBox({ onGo, busy }: { onGo: (p: string) => void; busy: boolean }) {
  const [prompt, setPrompt] = useState("");
  const go = () => {
    if (prompt.trim() && !busy) onGo(prompt.trim());
  };
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        go();
      }}
      className="flex w-full flex-col gap-2"
    >
      <textarea
        value={prompt}
        onChange={(e) => setPrompt(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            go();
          }
        }}
        rows={3}
        maxLength={2000}
        aria-label="Describe a room. Enter builds it, Shift+Enter starts a new line."
        placeholder="Describe a cozy room… a treehouse in a storm?"
        className="max-h-48 min-h-16 w-full resize-y rounded-md bg-white/60 px-3 py-2 text-sm leading-snug text-stone-900 ring-1 ring-black/15 placeholder:text-stone-600 focus:bg-white/80 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2b4a8b]"
      />
      <button
        type="submit"
        disabled={busy || !prompt.trim()}
        className={`self-end rounded-full bg-stone-900 px-4 py-2 text-sm font-semibold text-amber-50 transition hover:bg-stone-700 disabled:opacity-35 ${PAPER_FOCUS}`}
      >
        {busy ? "Building…" : "✨ Build it"}
      </button>
      <div className="flex flex-wrap gap-1.5">
        {LIVE_IDEAS.map((idea) => (
          <button key={idea} type="button" onClick={() => setPrompt(idea)} className={`rounded-full bg-black/5 px-3 py-1 text-[11px] ring-1 ring-black/10 hover:bg-black/10 ${PAPER_FOCUS}`}>
            {idea}
          </button>
        ))}
      </div>
    </form>
  );
}
