"use client";

/**
 * Share: a butter note pinned flat under the top bar's right end, folded to
 * a small "Share" tab. Open, it offers "Copy for your AI" (the ready-to-paste
 * message with the setup link) and, underneath, a Room link for a friend.
 * After a copy it shows where to paste, and stays until you click elsewhere,
 * press Escape or fold it. It always starts folded, so it never opens over the
 * wall on its own. If the browser won't copy, the text is shown to copy by hand.
 *
 * It's a pinned note (see PinnedNote), hung beside the Tip jar.
 */

import { useId, useRef, useState } from "react";
import { paperStyle } from "@/room/paper";
import { FoldButton, PINNED_INK as ink, PINNED_NOTE, PINNED_QUIET as quiet, PINNED_TAB, useFoldAway } from "@/room/PinnedNote";
import { currentSnapshot, roomLinkNow } from "./current";
import { usePaintStore } from "@/room/painting";
import { aiMessage, friendMessage } from "./message";
import { linkFor } from "./snapshot";

/**
 * Copy text that's still being made (the link is compressed asynchronously).
 * A ClipboardItem holding a promise keeps the click's permission in Safari,
 * where an await before writeText would lose it.
 */
async function copyLater(text: Promise<string>): Promise<void> {
  if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
    try {
      await navigator.clipboard.write([new ClipboardItem({ "text/plain": text.then((t) => new Blob([t], { type: "text/plain" })) })]);
      return;
    } catch {
      /* fall through: some browsers refuse a promise here */
    }
  }
  await navigator.clipboard.writeText(await text);
}

/** Where the copy stands; on failure, the text to copy by hand. */
type Copied = { state: "idle" } | { state: "done" } | { state: "failed"; text: string };
const IDLE: Copied = { state: "idle" };

/**
 * The copy, by hand: the whole text in a box the browser lets you copy from.
 * Focus stays where you left it (the copy fails asynchronously, so moving it
 * could yank you from wherever you've gone since); the failure is announced
 * instead, and the box is next in tab order and selects itself when reached or clicked.
 */
function CopyByHand({ text, what }: { text: string; what: string }) {
  const id = useId();
  const selectAll = (e: { currentTarget: HTMLTextAreaElement }) => e.currentTarget.select();
  return (
    <div className="mt-2 text-[11.5px] leading-snug text-stone-800">
      <p id={id} role="alert">
        Your browser wouldn&rsquo;t copy {what}. Select it all and copy it yourself:
      </p>
      <textarea
        readOnly
        value={text}
        rows={3}
        aria-labelledby={id}
        onFocus={selectAll}
        onClick={selectAll}
        className="mt-1 block w-full resize-none rounded border border-stone-900/20 bg-white/70 p-1.5 font-mono text-[11px] leading-snug focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-600"
      />
    </div>
  );
}

export function ShareTab({ title }: { title: string }) {
  const [open, setOpen] = useState(false);
  const [ai, setAi] = useState<Copied>(IDLE);
  const [friend, setFriend] = useState<Copied>(IDLE);
  const tab = useRef<HTMLButtonElement>(null);
  const note = useRef<HTMLElement>(null);
  const copyButton = useRef<HTMLButtonElement>(null);
  // A room being painted shares once its id is in the program, so a friend gets the same picture.
  const painting = usePaintStore((s) => s.veil !== null);

  const close = (focusTab: boolean) => {
    setOpen(false);
    setAi(IDLE);
    setFriend(IDLE);
    if (focusTab) requestAnimationFrame(() => tab.current?.focus());
  };

  useFoldAway(open, note, close);

  const copyForAi = () => {
    // One Snapshot for both the link and the readable copy.
    const snapshot = currentSnapshot();
    const text = linkFor(`${location.origin}${location.pathname}`, snapshot).then((link) => aiMessage({ link, snapshot, agents: `${location.origin}/agents` }));
    copyLater(text).then(
      () => setAi({ state: "done" }),
      () => void text.then((t) => setAi({ state: "failed", text: t })),
    );
  };

  const copyForFriend = () => {
    const text = roomLinkNow().then((link) => friendMessage({ link, title }));
    copyLater(text).then(
      () => setFriend({ state: "done" }),
      () => void text.then((t) => setFriend({ state: "failed", text: t })),
    );
  };

  if (!open)
    return (
      <button
        ref={tab}
        data-keep-clear="hard"
        aria-expanded={false}
        onClick={() => {
          setOpen(true);
          requestAnimationFrame(() => copyButton.current?.focus());
        }}
        className={PINNED_TAB}
        style={paperStyle("butter")}
      >
        <span aria-hidden>🤖 </span>Share
      </button>
    );

  return (
    <section ref={note} data-keep-clear="hard" aria-label="Share" className={PINNED_NOTE} style={paperStyle("butter")}>
      <FoldButton label="Fold the share note" onFold={() => close(true)} />
      {ai.state === "done" ? (
        <>
          <p className="pr-6 text-[13px] font-semibold leading-tight">Copied. Now:</p>
          <ol className="mt-1.5 list-decimal space-y-1 pl-4 text-[13px] leading-snug" aria-live="polite">
            <li>
              Open <AiLink href="https://claude.ai/new">Claude</AiLink>, <AiLink href="https://chatgpt.com/">ChatGPT</AiLink> or{" "}
              <AiLink href="https://gemini.google.com/app">Gemini</AiLink>
            </li>
            <li>Paste</li>
            <li>It keeps your room and your plan</li>
          </ol>
        </>
      ) : (
        <>
          <p className="pr-6 text-[15px] font-semibold leading-tight">
            <span aria-hidden>🤖 </span>Keep this room with your AI
          </p>
          <p className="mt-1 text-[12px] leading-snug text-stone-800">It can track your plan and set the room up again.</p>
          <button ref={copyButton} className={`${ink} mt-3 disabled:opacity-60`} onClick={copyForAi} disabled={painting}>
            {painting ? "Still painting…" : "Copy for your AI"}
          </button>
          {ai.state === "failed" ? <CopyByHand text={ai.text} what="the message" /> : null}
        </>
      )}
      <button className={`${quiet} mt-2 block disabled:opacity-60`} onClick={copyForFriend} disabled={painting} aria-live="polite">
        {friend.state === "done" ? "Room link copied" : painting ? "Still painting…" : "or send the room to a friend"}
      </button>
      {friend.state === "failed" ? <CopyByHand text={friend.text} what="the link" /> : null}
    </section>
  );
}

/** One of the AIs to paste into, opened in a new tab. */
function AiLink({ href, children }: { href: string; children: string }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="underline decoration-1 underline-offset-2 hover:decoration-2 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-stone-900">
      {children}
    </a>
  );
}
