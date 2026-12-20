"use client";

/**
 * The Tip jar: a peach note pinned under the top bar beside Share, folded to a
 * small "Tip jar" tab. Open, it says the AI's tokens are paid for personally
 * and links to Ko-fi. It's passive: it always starts folded and never opens,
 * nudges or counts on its own.
 */

import { useRef, useState } from "react";
import { paperStyle } from "./paper";
import { FoldButton, PINNED_INK, PINNED_NOTE, PINNED_TAB, useFoldAway } from "./PinnedNote";

export const TIP_JAR_URL = "https://ko-fi.com/danielbank";

export function TipJar() {
  const [open, setOpen] = useState(false);
  const tab = useRef<HTMLButtonElement>(null);
  const note = useRef<HTMLElement>(null);
  const link = useRef<HTMLAnchorElement>(null);

  const close = (focusTab: boolean) => {
    setOpen(false);
    if (focusTab) requestAnimationFrame(() => tab.current?.focus());
  };
  useFoldAway(open, note, close);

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
        className={PINNED_TAB}
        style={paperStyle("sky")}
      >
        <span aria-hidden>☕ </span>Tip jar
      </button>
    );

  return (
    <section ref={note} data-keep-clear="hard" aria-label="Tip jar" className={PINNED_NOTE} style={paperStyle("sky")}>
      <FoldButton label="Fold the tip jar" onFold={() => close(true)} />
      <p className="pr-6 text-[15px] font-semibold leading-tight">
        <span aria-hidden>☕ </span>The tokens are on me
      </p>
      <p className="mt-1 text-[12px] leading-snug text-stone-800">
        Every room and plan here is written by an AI I pay for myself. If Cozytopia helps you focus, a tip keeps it free for everyone.
      </p>
      <a ref={link} href={TIP_JAR_URL} target="_blank" rel="noopener noreferrer" className={`${PINNED_INK} mt-3 text-center`}>
        Chip in on Ko-fi
      </a>
      <p className="mt-2 text-xs text-stone-700">It goes to me, not a charity.</p>
    </section>
  );
}
