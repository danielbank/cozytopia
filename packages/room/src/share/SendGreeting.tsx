"use client";

/**
 * Share's "Send a greeting": the room on screen and the stickies the sender
 * ticks, as a Room link to copy or a QR code to scan. The Room's own stickies
 * start ticked; the ticks are never saved, so they start over each time Share
 * opens (this unmounts when Share folds).
 *
 * Copy link and QR code give a short Room link (`cozytopia.app/g/<words>-<tail>`),
 * made when one of them is pressed (never while typing) under the link words,
 * which start as the words the sender last typed and made a short link under
 * for this Room (kept in memory for the page's life, so folding Share or a
 * Patch to the room doesn't lose them; words the server refused, words taken
 * from a sticky, and words with no Room are never kept), else as the first
 * ticked sticky's first line. When one can't be made,
 * they give the long link and say why; the QR code then shows only while the
 * long link is short enough to scan from a screen. The QR code is drawn here
 * and kept nowhere. Enter in the link words presses Copy link.
 */

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { QRCodeCanvas } from "qrcode.react";
import { PINNED_QUIET as quiet } from "../PinnedNote";
import { stickyHeadline } from "../board/model";
import { useBoard } from "../board/store";
import { cardChoicesNow, roomLinkNow } from "./current";
import { shortLinkFor } from "./makeShortLink";
import { MAX_WORDS_CHARS, SHORT_LINK_NOTE, SHORT_LINK_PATH, slugWords } from "./shortLink";
import { QR_SCAN_MAX } from "./snapshot";

const BUTTON =
  "flex-1 rounded-md border border-stone-900/40 px-2 py-1.5 text-xs font-semibold hover:bg-stone-900/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-600 aria-pressed:bg-stone-900/10 pointer-coarse:min-h-11";

type CopyLater = (text: Promise<string>) => Promise<void>;

/** The typed words the last short link was made under, by Room key (a Patch keeps the key). Never saved. */
const keptFor = new Map<string, string>();

export function SendGreeting({
  title,
  painting,
  copyLater,
  onCopyFailed,
}: {
  title: string;
  painting: boolean;
  copyLater: CopyLater;
  onCopyFailed: (text: string | null) => void;
}) {
  const [choices] = useState(cardChoicesNow);
  const [ticked, setTicked] = useState(() => new Set(choices.filter((c) => c.ticked).map((c) => c.sticky.id)));
  const chosen = choices.filter((c) => ticked.has(c.sticky.id)).map((c) => c.sticky.id);
  const key = chosen.join("\n");
  // What the ticked stickies say now: an edit while Share is open redraws the QR code too.
  const content = useBoard((b) => JSON.stringify(b.stickies.filter((s) => ticked.has(s.id))));
  // The long link, with the card (ticks and what they say) it was made for.
  const [made, setMade] = useState<{ card: string; link: string } | null>(null);
  const card = `${key}\n\n${content}`;
  const link = made?.link ?? null;
  const [copied, setCopied] = useState(false);
  const [showQr, setShowQr] = useState(false);
  const legend = useId();
  // The link words: the sender's once they've typed (or kept from their last
  // short link in this Room), else the first ticked sticky's first line.
  const room = useBoard((b) => b.room);
  const [typed, setTyped] = useState<string | null>(() => (room === null ? null : (keptFor.get(room) ?? null)));
  const greeting = choices.find((c) => ticked.has(c.sticky.id))?.sticky.text ?? "";
  const words = typed ?? (slugWords(greeting) || slugWords(title) || "greetings");
  // Read when a short link comes back, not when it was asked for: the Room may
  // have changed since, and an older request may come back after a newer one.
  const latest = useRef({ room, typed });
  useEffect(() => {
    latest.current = { room, typed };
  }, [room, typed]);
  const keep = useCallback((w: string) => {
    const { room, typed } = latest.current;
    // Only words the sender typed, in a Room, and still the words shown.
    if (room !== null && typed !== null && slugWords(typed) === w) keptFor.set(room, w);
  }, []);
  const { current, shorten } = useShortLink(words, link, keep);

  /** Anything that changes the card puts the QR code away: it's made again only when asked for. */
  const changed = () => {
    setCopied(false);
    setShowQr(false);
    // A copy-by-hand link from before carries the old card.
    onCopyFailed(null);
  };

  // The link for what's ticked now, to size the QR code and draw it.
  useEffect(() => {
    if (painting) return;
    let live = true;
    void roomLinkNow(key ? key.split("\n") : []).then((l) => live && setMade({ card, link: l }));
    return () => {
      live = false;
    };
  }, [key, card, painting]);

  // An edit to a ticked sticky on the Board changes the card as a tick does: the
  // QR code is put away rather than made again (a new short link) on each keystroke.
  const lastContent = useRef(content);
  useEffect(() => {
    if (lastContent.current === content) return;
    lastContent.current = content;
    changed();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- changed() only sets state
  }, [content]);

  const toggle = (id: string) => {
    setTicked((t) => {
      const next = new Set(t);
      if (!next.delete(id)) next.add(id);
      return next;
    });
    changed();
  };

  const copy = () => {
    // A short link already made for this card is copied as it is: no wait, and
    // no new one for a running timer whose time left has moved on since.
    const fresh = () =>
      roomLinkNow(chosen).then((l) => {
        // The short link under the buttons is for this link.
        setMade({ card, link: l });
        return l;
      });
    const text = current?.url && made?.card === card ? Promise.resolve(current.url) : quickly(fresh(), shorten);
    copyLater(text).then(
      () => {
        setCopied(true);
        onCopyFailed(null);
      },
      () => void text.then(onCopyFailed),
    );
  };

  useEffect(() => {
    if (showQr && link !== null && made?.card === card && !current) void shorten(link);
  }, [showQr, link, made?.card, card, current, shorten]);

  // The QR code's link: the short one, else the long one while it's short enough to scan.
  const longScans = link !== null && link.length <= QR_SCAN_MAX;
  const qrLink = current?.url ?? (current && longScans ? link : null);

  return (
    <>
      <hr className="my-3 border-stone-900/15" />
      <p className="text-[15px] font-semibold leading-tight">
        <span aria-hidden>💌 </span>Send a greeting
      </p>
      <p className="mt-1 text-[12px] leading-snug text-stone-800">This room and its notes, for a friend. Write them a sticky first.</p>
      {choices.length ? (
        <fieldset className="mt-2" aria-labelledby={legend}>
          <p id={legend} className="text-[11.5px] leading-snug text-stone-700">
            Stickies it carries:
          </p>
          <ul className="mt-1 max-h-28 space-y-0.5 overflow-y-auto pointer-coarse:max-h-36 pointer-coarse:space-y-0">
            {choices.map(({ sticky }) => (
              <li key={sticky.id}>
                <label className="flex cursor-pointer items-start gap-1.5 text-[12px] leading-snug pointer-coarse:min-h-11 pointer-coarse:items-center">
                  <input
                    type="checkbox"
                    checked={ticked.has(sticky.id)}
                    onChange={() => toggle(sticky.id)}
                    className="mt-[3px] accent-stone-800 pointer-coarse:mt-0"
                  />
                  <span className="min-w-0 break-words">{stickyHeadline(sticky)}</span>
                </label>
              </li>
            ))}
          </ul>
        </fieldset>
      ) : null}
      <LinkWords
        words={words}
        onType={(w) => {
          setTyped(w);
          changed();
        }}
        onDone={() => typed !== null && setTyped(slugWords(typed))}
        onEnter={() => {
          if (painting) return;
          // Shown tidied ("cozy-piano-" → "cozy-piano"), as the short link is made.
          if (typed !== null) setTyped(slugWords(typed));
          copy();
        }}
      />
      {painting ? (
        <p className="mt-2 text-xs text-stone-700">Still painting…</p>
      ) : (
        <>
          <div className="mt-2 flex gap-1.5">
            <button className={BUTTON} onClick={() => copy()} aria-live="polite">
              {copied ? "Link copied" : "Copy link"}
            </button>
            {link !== null ? (
              <button className={BUTTON} aria-pressed={showQr} onClick={() => setShowQr((v) => !v)}>
                QR code
              </button>
            ) : null}
          </div>
          <LinkStatus current={current} showQr={showQr} qrLink={qrLink} title={title} />
        </>
      )}
    </>
  );
}

/**
 * Most browsers only let a click write to the clipboard for a few seconds
 * after it. The long link, then the short one if it comes in time; else the
 * long one is copied, and the short one shows under the buttons when it's made.
 */
const COPY_WAIT_MS = 3_000;
function quickly(long: Promise<string>, shorten: (long: string) => Promise<string>): Promise<string> {
  return long.then((l) => Promise.race([shorten(l), new Promise<string>((done) => setTimeout(() => done(l), COPY_WAIT_MS))]));
}

/**
 * The short link for the card: `current` is the last one asked for while its
 * words and long link are still the card's (its URL, or why there isn't one);
 * `shorten` asks for it (made once, then reused) and answers the long link
 * when one can't be made. Links are made under the words tidied ("cozy-piano-"
 * → "cozy-piano"), whichever way they were asked for. `onMade` hears the words
 * of each one made.
 */
function useShortLink(words: string, link: string | null, onMade: (words: string) => void) {
  const [short, setShort] = useState<{ key: string; url?: string; reason?: string } | null>(null);
  const tidy = slugWords(words);
  const current = short && link !== null && short.key === `${tidy}\n${link}` ? short : null;
  const shorten = useCallback(
    (long: string) => {
      const key = `${tidy}\n${long}`;
      return shortLinkFor(long, tidy).then(
        (url) => {
          onMade(tidy);
          setShort({ key, url });
          return url;
        },
        (e: unknown) => {
          setShort({ key, reason: (e as Error).message });
          return long;
        },
      );
    },
    [tidy, onMade],
  );
  return { current, shorten };
}

/** The short link's words, between the site's address and the tail the server adds. */
function LinkWords({
  words,
  onType,
  onDone,
  onEnter,
}: {
  words: string;
  onType: (words: string) => void;
  onDone: () => void;
  onEnter: () => void;
}) {
  return (
    <label className="mt-2 block text-[11.5px] leading-snug text-stone-700">
      Link words: <span className="font-mono text-[11px]">{`cozytopia.app${SHORT_LINK_PATH}…`}</span>
      <span className="mt-0.5 flex items-center rounded-md border border-stone-900/30 bg-white/50 px-1.5 py-1 font-mono text-[11px] focus-within:ring-2 focus-within:ring-amber-600 pointer-coarse:min-h-11 pointer-coarse:text-base">
        <input
          value={words}
          maxLength={MAX_WORDS_CHARS}
          spellCheck={false}
          autoCapitalize="none"
          autoComplete="off"
          onChange={(e) =>
            onType(
              e.target.value
                .toLowerCase()
                .replace(/[^a-z0-9]+/g, "-")
                .replace(/^-+/, ""),
            )
          }
          onBlur={onDone}
          onKeyDown={(e) => {
            // Not while an input method is still composing a word (Safari sends
            // the Enter that ends a composition after it, flagged only by 229).
            if (e.key !== "Enter" || e.nativeEvent.isComposing || e.keyCode === 229) return;
            e.preventDefault();
            onEnter();
          }}
          className="min-w-0 flex-1 bg-transparent text-stone-900 outline-none"
        />
        <span className="shrink-0 text-stone-500" aria-hidden>
          -····
        </span>
      </span>
    </label>
  );
}

/** Under the buttons: the short link and what it means, or why there isn't one; and the QR code. */
function LinkStatus({
  current,
  showQr,
  qrLink,
  title,
}: {
  current: { url?: string; reason?: string } | null;
  showQr: boolean;
  qrLink: string | null;
  title: string;
}) {
  const say = (text: string) => <p className="mt-1.5 text-[11.5px] leading-snug text-stone-700">{text}</p>;
  return (
    <>
      {current?.url ? (
        <p className="mt-1.5 text-[11.5px] leading-snug text-stone-700">
          <span className="break-all font-mono text-stone-900">{current.url.replace(/^https?:\/\//, "")}</span>
          <br />
          {SHORT_LINK_NOTE}
        </p>
      ) : current?.reason ? (
        say(current.reason)
      ) : null}
      {showQr && !current ? say("Making a short link…") : null}
      {showQr && current && !qrLink ? say("Too long for a QR code. Send the link instead.") : null}
      {showQr && qrLink ? <QrCode key={qrLink} link={qrLink} title={title} /> : null}
    </>
  );
}

/**
 * The QR code as an <img>, so a phone can press and hold to save it. It's
 * drawn on a hidden canvas, then turned into a PNG. The caller keys it by
 * link, so a new link starts it fresh, "Picture copied" and all.
 */
function QrCode({ link, title }: { link: string; title: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [png, setPng] = useState<string | null>(null);
  const [picture, setPicture] = useState<"idle" | "copied" | "failed">("idle");

  useEffect(() => {
    if (canvas.current) setPng(canvas.current.toDataURL("image/png"));
  }, [link]);

  const copyPicture = async () => {
    const drawn = canvas.current;
    if (!drawn) return;
    // The PNG comes straight off the canvas, handed over as a promise so
    // Safari still counts the write as part of the click.
    const blob = new Promise<Blob>((resolve, reject) =>
      drawn.toBlob((b) => (b ? resolve(b) : reject(new Error("No picture"))), "image/png"),
    );
    try {
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      setPicture("copied");
    } catch {
      setPicture("failed");
    }
  };

  const save = () => {
    if (!png) return;
    const a = document.createElement("a");
    a.href = png;
    a.download = `${title.replace(/[^\w ]+/g, "").trim() || "Cozytopia"} QR code.png`;
    a.click();
  };

  return (
    <div className="mt-2 flex flex-col items-center">
      <QRCodeCanvas ref={canvas} value={link} size={512} level="L" marginSize={2} bgColor="#ffffff" fgColor="#1c1917" className="hidden" />
      {png ? (
        // eslint-disable-next-line @next/next/no-img-element -- a data: URL drawn here; an <img> is what a phone can press and hold to save
        <img
          src={png}
          width={168}
          height={168}
          alt={`QR code for a link to ${title}`}
          className="block rounded-sm"
          style={{ imageRendering: "pixelated" }}
        />
      ) : (
        <div style={{ width: 168, height: 168 }} />
      )}
      <p className="mt-1 hidden text-[11px] leading-snug text-stone-700 pointer-coarse:block">Press and hold the code to save it.</p>
      <div className="mt-1 flex gap-3 pointer-coarse:hidden">
        <button className={quiet} onClick={copyPicture} aria-live="polite">
          {picture === "copied" ? "Picture copied" : picture === "failed" ? "Couldn’t copy; use Save" : "Copy picture"}
        </button>
        <button className={quiet} onClick={save}>
          Save
        </button>
      </div>
    </div>
  );
}
