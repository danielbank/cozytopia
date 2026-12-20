"use client";

/**
 * The upvote note: Cozytopia's Burn The Chat entry, pinned under the top bar
 * beside the Tip jar and Share. Folded, its tab says how long is left, more
 * pressingly as voting nears its close; open, it links the entry. Like the
 * Tip jar it never opens itself. After voting closes it looks back instead.
 */

import { useRef, useState, useSyncExternalStore } from "react";
import { paperStyle } from "./paper";
import { FoldButton, PINNED_INK, PINNED_NOTE, PINNED_TAB, useFoldAway } from "./PinnedNote";
import { ENTRY_URL, upvoteWords } from "./upvote";

const TICK = 30_000;
const subscribe = (cb: () => void) => {
  const t = setInterval(cb, TICK);
  return () => clearInterval(t);
};

/**
 * The time, to the last half minute; null while server rendering and
 * hydrating, so the deadline's words never disagree with the server's.
 */
export function useVotingClock(): number | null {
  return useSyncExternalStore(
    subscribe,
    () => Math.floor(Date.now() / TICK) * TICK,
    () => null,
  );
}

/** A small up arrow, drawn to sit on the tab's text line. */
function UpvoteArrow() {
  return (
    <svg aria-hidden width="10" height="10" viewBox="0 0 10 10" className="mr-1 inline-block align-[-0.5px]" fill="currentColor">
      <path d="M5 1.2 9.2 8H.8z" />
    </svg>
  );
}

export function UpvoteNote() {
  const now = useVotingClock();
  const [open, setOpen] = useState(false);
  const tab = useRef<HTMLButtonElement>(null);
  const note = useRef<HTMLElement>(null);
  const link = useRef<HTMLAnchorElement>(null);

  const close = (focusTab: boolean) => {
    setOpen(false);
    if (focusTab) requestAnimationFrame(() => tab.current?.focus());
  };
  useFoldAway(open, note, close);

  if (now === null) return null;
  const w = upvoteWords(now);
  const closed = w.stage === "closed";

  if (!open)
    return (
      <button
        ref={tab}
        data-keep-clear="hard"
        aria-expanded={false}
        onClick={() => {
          setOpen(true);
          requestAnimationFrame(() => link.current?.focus());
        }}
        className={`${PINNED_TAB} whitespace-nowrap tabular-nums`}
        style={paperStyle(w.color)}
      >
        {closed ? null : <UpvoteArrow />}
        {w.tab}
      </button>
    );

  return (
    <section
      ref={note}
      data-keep-clear="hard"
      aria-label={closed ? "Burn The Chat" : "Upvote Cozytopia"}
      className={PINNED_NOTE}
      style={paperStyle(w.color)}
    >
      <FoldButton label="Fold the upvote note" onFold={() => close(true)} />
      <p className="pr-6 text-[15px] font-semibold leading-tight tabular-nums">{w.title}</p>
      <p className="mt-1 text-[12px] leading-snug text-stone-800">{w.body}</p>
      <a ref={link} href={ENTRY_URL} target="_blank" rel="noopener noreferrer" className={`${PINNED_INK} mt-3 text-center`}>
        {closed ? null : <UpvoteArrow />}
        {w.action}
      </a>
      {closed ? null : <p className="mt-2 text-xs text-stone-700">One vote each, on burnthechat.com.</p>}
    </section>
  );
}
