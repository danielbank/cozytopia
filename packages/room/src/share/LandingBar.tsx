"use client";

/**
 * The slim bar a setup link lands with: "Your AI set this up · ▶ Start the
 * music · Undo · What changed?". What changed? shows the room beside what the
 * link actually changed: the new stickies as they look on the wall, and where
 * the old ones went (put away, in Recently deleted, their to-dos in the Brain
 * dump), with Undo right there. Closing it only closes it: the bar, and its
 * Undo, stay until the × is tapped. A Room link gets the bar without Undo or
 * What changed?.
 */

import { useRef, useState } from "react";
import { useStore } from "zustand";
import { boardStore } from "../board/store";
import { stickyHeadline, stickyLabel, type BoardSticky } from "../board/model";
import { paperStyle } from "../paper";
import { useRoomStore } from "../store";
import { useModal } from "../modal";
import { CloseIcon, PlayIcon } from "../chromeIcons";
import { dismissLanding, fromBefore, landingChange, loadPending, undoLanding, useLanding, type LandingBar as Bar } from "./landing";
import { PHONE } from "../media";
import { TOAST, TOAST_ACTION, TOAST_BOTTOM } from "../toast";

/** How many new stickies What changed? draws before "and N more". */
const SHOWN = 6;

function notes(bar: Bar): string[] {
  const out: string[] = [];
  if (bar.fellBackTo) out.push(`The link's room couldn't be opened, so you're in ${bar.fellBackTo}.`);
  if (bar.newer) out.push("The plan in this link needs a newer Cozytopia, so only the room opened.");
  if (bar.planDropped) out.push("The plan in this link couldn't be read, so your stickies stay as they were.");
  return out;
}

/** "and N more", under a list cut short at SHOWN. */
function More({ total }: { total: number }) {
  return total > SHOWN ? <p className="text-xs text-amber-50/85">and {total - SHOWN} more</p> : null;
}

/** The room the link opened, as a photo. */
function RoomPhoto({ title }: { title: string }) {
  const scene = useRoomStore((r) => r.scene);
  return (
    <figure className="w-[min(300px,100%)] rotate-[-1deg] bg-white p-2 pb-6 shadow-xl">
      <div className="relative aspect-[4/3] w-full overflow-hidden bg-stone-800">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {scene?.view ? <img src={scene.view} alt="" className="absolute inset-0 h-full w-full object-cover" /> : null}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {scene ? <img src={scene.still} alt="" className="absolute inset-0 h-full w-full object-cover" /> : null}
      </div>
      <figcaption className="mt-2 text-center text-[13px]">{title}</figcaption>
    </figure>
  );
}

/** The new stickies, as they look on the wall; or, when nothing changed at all, a word saying so. */
function NewOnWall({ added, anyChanged }: { added: BoardSticky[]; anyChanged: boolean }) {
  // Only rewrites: the Changed list says it all.
  if (!added.length && anyChanged) return null;
  return (
    <>
      <p className="text-[11px] font-semibold uppercase tracking-wide text-amber-100/80">New on your wall</p>
      {added.length ? (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(128px,1fr))] gap-3">
          {added.slice(0, SHOWN).map((s, i) => (
            // Each one as it looks on the wall: its own paper and its own label.
            <li
              key={s.id}
              className="sticky-paper relative px-3 pb-3 pt-4 text-[12.5px] leading-snug"
              style={{
                ...paperStyle(s.color),
                rotate: `${[1.2, -1, 1.6, -1.4, 0.8, -0.6][i]}deg`,
              }}
            >
              <span className="absolute right-2 top-1 text-[9.5px] font-semibold uppercase tracking-wide opacity-60">{stickyLabel(s)}</span>
              {stickyHeadline(s)}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-amber-50/90">Nothing new: the room changed, your stickies didn&rsquo;t.</p>
      )}
      <More total={added.length} />
    </>
  );
}

/** The stickies the link rewrote in place. */
function ChangedStickies({ changed }: { changed: BoardSticky[] }) {
  if (!changed.length) return null;
  return (
    <>
      <p className="mt-2 text-[11px] font-semibold uppercase tracking-wide text-amber-100/80">Changed</p>
      {changed.slice(0, SHOWN).map((s) => (
        <p key={s.id} className="text-sm leading-snug text-amber-50/95">
          Changed: {stickyHeadline(s)}
        </p>
      ))}
      <More total={changed.length} />
    </>
  );
}

/** Where the old stickies went: put away, in Recently deleted, their to-dos in the Brain dump. */
function FromBefore({ lines }: { lines: string[] }) {
  if (!lines.length) return null;
  return (
    <>
      <p className="mt-2 text-[11px] font-semibold uppercase tracking-wide text-amber-100/80">From before</p>
      {lines.map((l) => (
        <p key={l} className="text-sm leading-snug text-amber-50/95">
          {l}
        </p>
      ))}
    </>
  );
}

function WhatChanged({
  title,
  how,
  silent,
  onStartMusic,
  onClose,
}: {
  title: string;
  how: Bar["how"];
  silent: boolean;
  onStartMusic: () => void;
  onClose: () => void;
}) {
  const stickies = useStore(boardStore, (b) => b.stickies);
  // The Board before the link, as kept for Undo (read once: it doesn't change while this is open).
  const [pending] = useState(loadPending);
  const change = pending ? landingChange(pending.board, stickies, pending.putAway, how ?? "system") : null;
  const lines = change ? fromBefore(change) : [];
  const dialog = useRef<HTMLDialogElement>(null);
  const done = useRef<HTMLButtonElement>(null);
  useModal(dialog, { initial: done, coversRoom: true });
  const button =
    "inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-50 pointer-coarse:min-h-11";
  return (
    <dialog
      ref={dialog}
      aria-labelledby="what-changed-title"
      // A click on the dark backdrop closes it, the browser's own light dismiss.
      closedby="any"
      // The dialog is just the content box; the dark blur lives on its backdrop.
      // m-auto puts back the browser's centering, which Tailwind's reset zeroes.
      className="m-auto max-h-[calc(100dvh-2rem)] w-[min(48rem,calc(100vw-2rem))] max-w-none overflow-auto border-0 bg-transparent p-4 text-stone-900 backdrop:bg-black/60 backdrop:backdrop-blur-md"
      // Escape or a backdrop click: close, and nothing else (the bar and its Undo stay).
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <div className="flex w-full max-w-3xl flex-col items-center gap-5">
        <h2 id="what-changed-title" className="text-balance text-center font-script text-4xl text-amber-50 drop-shadow">
          Your AI changed your room
        </h2>
        <div className="flex w-full flex-wrap items-start justify-center gap-6">
          <RoomPhoto title={title} />
          <div className="flex min-w-0 max-w-[420px] flex-1 flex-col gap-3">
            <NewOnWall added={change?.added ?? []} anyChanged={!!change?.changed.length} />
            <ChangedStickies changed={change?.changed ?? []} />
            <FromBefore lines={lines} />
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-3">
          <button
            data-undo
            className={`${button} bg-white/10 text-amber-50 ring-1 ring-amber-50/40 hover:bg-white/20`}
            onClick={() => {
              undoLanding();
              onClose();
            }}
          >
            Undo all of it
          </button>
          {silent ? (
            <button className={`${button} bg-amber-300 text-stone-900 hover:bg-amber-200`} onClick={onStartMusic}>
              <PlayIcon />
              Start the music
            </button>
          ) : null}
          <button
            ref={done}
            className={`${button} ${silent ? "bg-white/90 text-stone-900 hover:bg-white" : "bg-amber-300 text-stone-900 hover:bg-amber-200"}`}
            onClick={onClose}
          >
            Done
          </button>
        </div>
      </div>
    </dialog>
  );
}

const LINK =
  "underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-200 rounded pointer-coarse:min-h-11";
const START =
  "inline-flex items-center gap-1.5 rounded-full bg-amber-300 font-semibold text-stone-900 hover:bg-amber-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-50 pointer-coarse:min-h-11";

/** What the bar says it is: in full, and short for a phone. */
function headline(bar: Bar): { lead: string; short: string } {
  if (bar.byApi) return { lead: "Your AI changed your room", short: "Your AI's change" };
  if (bar.kind !== "plan") return { lead: "This room was shared with you", short: "A shared room" };
  return { lead: bar.restored ? "Your AI set this up earlier" : "Your AI set this up", short: "Your AI's setup" };
}

/** Dismissed before the music started: the one thing still needed is the gesture. */
function StartMusicOnly({ onStartMusic }: { onStartMusic: () => void }) {
  return (
    <button
      data-keep-clear
      className={`${START} fixed inset-x-0 z-[60] mx-auto w-fit px-4 py-2 text-xs shadow-lg`}
      style={{ bottom: TOAST_BOTTOM }}
      onClick={onStartMusic}
    >
      <PlayIcon />
      Start the music
    </button>
  );
}

/** The landing bar, over the room. `onStartMusic` is the gesture that starts audio. */
export function LandingBar({ title, onStartMusic }: { title: string; onStartMusic: () => void }) {
  const bar = useLanding((l) => l.bar);
  const silent = useLanding((l) => l.silent);
  const [why, setWhy] = useState(false);
  if (!bar) return silent ? <StartMusicOnly onStartMusic={onStartMusic} /> : null;
  const plan = bar.kind === "plan";
  const said = notes(bar);
  const { lead, short } = headline(bar);
  return (
    <>
      {/* On a phone the bar sits where the request slip is: the slip steps aside until the bar is gone.
          Its words stay small there, so every action fits on its one row. */}
      <style>{`@media ${PHONE} { .request-slip { visibility: hidden; } }`}</style>
      <div
        data-keep-clear
        className={`${TOAST} fixed inset-x-0 z-[60] mx-auto flex w-fit max-w-[calc(100vw-24px)] flex-col gap-1 phone:text-xs`}
        style={{ bottom: TOAST_BOTTOM }}
      >
        {/* One line, even on a phone: a short lead there, and the close on the same row. */}
        <div className="flex items-center gap-x-3 max-sm:gap-x-2.5">
          <span role="status" className="whitespace-nowrap">
            <span className="max-sm:hidden">{lead}</span>
            <span className="sm:hidden">{short}</span>
          </span>
          {silent ? (
            <button className={`${START} px-3 py-1`} onClick={onStartMusic}>
              <PlayIcon />
              <span className="whitespace-nowrap">Start the music</span>
            </button>
          ) : null}
          {plan ? (
            <>
              <button data-undo className={`${TOAST_ACTION} whitespace-nowrap`} onClick={undoLanding}>
                Undo
              </button>
              <button className={`${TOAST_ACTION} whitespace-nowrap`} onClick={() => setWhy(true)}>
                What changed?
              </button>
            </>
          ) : null}
          <button
            className={`${LINK} ml-0.5 grid place-items-center px-1 opacity-80 pointer-coarse:min-w-11`}
            aria-label="Dismiss"
            onClick={dismissLanding}
          >
            <CloseIcon />
          </button>
        </div>
        {said.length ? (
          <span role="status" className="text-pretty text-amber-100/85">
            {said.join(" ")}
          </span>
        ) : null}
      </div>
      {why ? <WhatChanged title={title} how={bar.how} silent={silent} onStartMusic={onStartMusic} onClose={() => setWhy(false)} /> : null}
    </>
  );
}
