"use client";

/**
 * The quick scenes as places to go.
 *   - `PlaceButton`: one place (the lobby's region stickies and the picker both use it).
 *   - `PlaceFinder`: a combobox to find a place by typing (city, country or
 *     mood), best match first, with 🎲 for somewhere else. Arrow keys move,
 *     Enter opens the highlighted match, Escape clears; a search with no match
 *     hands the words on (to build, or to the slip).
 *   - `PlacePicker`: the top bar's one pill, naming where you are, that opens
 *     a `PlaceFinder` over every place by region.
 *   - `ScrollFade`: a scrolling box that fades out and says "more ↓" while there's more below.
 */

import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { useSceneCard, type SceneCard } from "./quickWeather";
import { anotherPlace, placeGroups, searchPlaces, type PlaceGroup } from "./places";
import type { RecordedScene } from "@cozytopia/room/scenes";

/** The focus ring on paper: one colour everywhere on the stickies and the picker. */
export const PAPER_FOCUS =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink-blue focus-visible:ring-offset-1 focus-visible:ring-offset-transparent";

/** Controls on paper are a finger's size on a touch screen. */
export const TOUCH = "pointer-coarse:min-h-11";

const PLACE_ROW = `flex w-full items-center gap-2 rounded-md px-1.5 py-1.5 text-left ring-1 ring-black/10 transition hover:bg-black/5 aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:hover:bg-transparent ${PAPER_FOCUS}`;

// --- ScrollFade ---

/** Whether the box has more to show below what's scrolled into view. */
function useMoreBelow(ref: RefObject<HTMLElement | null>): boolean {
  const [more, setMore] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const check = () => setMore(el.scrollTop + el.clientHeight < el.scrollHeight - 2);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    // The content changing size (a search narrowing) counts too.
    for (const c of el.children) ro.observe(c);
    const mo = new MutationObserver(check);
    mo.observe(el, { childList: true, subtree: true });
    el.addEventListener("scroll", check, { passive: true });
    return () => {
      ro.disconnect();
      mo.disconnect();
      el.removeEventListener("scroll", check);
    };
  }, [ref]);
  return more;
}

const FADE = "linear-gradient(to bottom, #000 78%, transparent)";

/**
 * A scrolling box that, while there's more below, fades at the bottom and
 * says "more ↓". It never holds the scroll: past either end, the page scrolls.
 */
export function ScrollFade({
  children,
  className = "",
  boxRef,
  ...rest
}: { children: ReactNode; className?: string; boxRef?: RefObject<HTMLDivElement | null> } & React.HTMLAttributes<HTMLDivElement>) {
  const own = useRef<HTMLDivElement>(null);
  const ref = boxRef ?? own;
  const more = useMoreBelow(ref);
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={ref}
        {...rest}
        className={`min-h-0 overflow-y-auto ${className}`}
        style={more ? { maskImage: FADE, WebkitMaskImage: FADE } : undefined}
      >
        {children}
      </div>
      {more ? (
        <p aria-hidden className="pointer-events-none absolute bottom-0 right-1 text-xs font-semibold">
          more ↓
        </p>
      ) : null}
    </div>
  );
}

// --- One place ---

interface PlaceButtonProps {
  scene: RecordedScene;
  onPick: (id: string) => void;
  /** It's the place playing now. */
  here?: boolean;
  /** A room is building: it can be read, but not picked yet. */
  busy?: boolean;
  /** It's what Enter in the search box would open. */
  active?: boolean;
  id?: string;
  /** In the finder's listbox it's an option, and only one option is a Tab stop. */
  option?: boolean;
  tabIndex?: number;
}

/** A place's hour there now, and its weather once that has come in (a designed room has neither). */
function PlaceNow({ card }: { card: SceneCard }) {
  if (card.status === "designed") return null;
  const hour = card.hour ? <span className="whitespace-nowrap">{card.hour}</span> : null;
  if (card.status === "ready") {
    return (
      <span className="text-xs leading-tight">
        <span className="mr-1 text-sm leading-none">{card.sky}</span>
        {card.weather} · {hour}
      </span>
    );
  }
  if (card.status === "unavailable") {
    return (
      <span className="text-xs leading-tight">
        {hour} · <span className="opacity-[.92]">weather unavailable</span>
      </span>
    );
  }
  return <span className="text-xs leading-tight">{hour}</span>;
}

/** The row's right edge: "here" for the place playing now, or ↵ for what Enter would open. */
function PlaceMark({ here, active }: { here: boolean; active: boolean }) {
  if (here) return <span className="shrink-0 pr-1 text-xs font-semibold">here</span>;
  if (!active) return null;
  return (
    <span aria-hidden className="shrink-0 pr-1 text-xs font-semibold text-ink-blue">
      ↵
    </span>
  );
}

/** One place: its own emoji and name, the weather and hour there now, and the room's mood. */
export function PlaceButton({ scene, onPick, here = false, busy = false, active = false, id, option = false, tabIndex }: PlaceButtonProps) {
  const card = useSceneCard()(scene);
  const moodId = useId();
  return (
    <button
      id={id}
      type="button"
      role={option ? "option" : undefined}
      aria-selected={option ? active : undefined}
      tabIndex={tabIndex}
      data-place={scene.id}
      aria-disabled={busy || undefined}
      onClick={() => {
        if (!busy) onPick(scene.id);
      }}
      aria-label={here ? `${card.name}, you're here` : card.name}
      aria-describedby={moodId}
      aria-current={here ? "true" : undefined}
      className={`${PLACE_ROW} scroll-mt-9 ${here ? "bg-black/[.08]" : ""} ${active ? "ring-2 ring-ink-blue/70" : ""}`}
    >
      <span aria-hidden className="text-xl leading-none">
        {card.emoji}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-[15px] font-semibold leading-tight">{card.short}</span>
        <PlaceNow card={card} />
        <span id={moodId} className="line-clamp-1 text-xs leading-tight opacity-[.92]">
          {card.mood}
        </span>
      </span>
      <PlaceMark here={here} active={active} />
    </button>
  );
}

// --- Finding a place ---

interface PlaceFinderProps {
  scenes: readonly RecordedScene[];
  currentId?: string | null;
  busy?: boolean;
  onPick: (id: string) => void;
  /** What a search that matches no place offers to do with the words. */
  noMatch: { label: (q: string) => string; run: (q: string) => void };
  /** Escape with nothing typed (the picker closes). */
  onEscape?: () => void;
  /** Shown instead of the places while nothing is typed (the lobby's region links); without it, every place by region. */
  idle?: ReactNode;
  autoFocus?: boolean;
  /** Classes for the scrolling list. */
  listClassName?: string;
  /** Told whether anything is typed (the lobby makes room for the matches). */
  onSearching?: (searching: boolean) => void;
}

/**
 * What the finder shows for what's typed: the matches while searching,
 * otherwise every place by region (or the idle content, when there is some).
 */
function finderView(scenes: readonly RecordedScene[], q: string, currentId: string | null, hasIdle: boolean) {
  const results = q ? searchPlaces(scenes, q) : null;
  const groups = results ? null : placeGroups(scenes);
  const showIdle = !q && hasIdle;
  const shown = results ?? groups!.flatMap((g) => g.scenes);
  /** The one place Tab lands on in the list: where you are, else the first. */
  const rover = shown.find((s) => s.id === currentId)?.id ?? shown[0]?.id;
  return { results, groups, showIdle, rover, listShown: !showIdle && shown.length > 0 };
}

export function PlaceFinder({
  scenes,
  currentId = null,
  busy = false,
  onPick,
  noMatch,
  onEscape,
  idle,
  autoFocus = false,
  listClassName = "",
  onSearching,
}: PlaceFinderProps) {
  const [query, setQuery] = useState("");
  const [typing, setTyping] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const uid = useId();
  const listId = `${uid}-list`;
  const card = useSceneCard();

  const q = query.trim();
  const { results, groups, showIdle, rover, listShown } = finderView(scenes, q, currentId, idle !== undefined);
  /** What Enter in the box opens: the best match, highlighted while you type. */
  const first = typing ? results?.[0] : undefined;
  const optionId = (id: string) => `${uid}-${id}`;

  useEffect(() => {
    if (autoFocus) inputRef.current?.focus();
  }, [autoFocus]);

  const setQ = (v: string) => {
    setQuery(v);
    onSearching?.(v.trim() !== "");
  };

  const surprise = () => {
    const s = anotherPlace(scenes, currentId);
    if (s && !busy) onPick(s.id);
  };

  const onKey = (e: React.KeyboardEvent) => {
    const items = [...(listRef.current?.querySelectorAll<HTMLButtonElement>("[data-place]") ?? [])];
    const i = items.findIndex((el) => el === document.activeElement);
    const inInput = document.activeElement === inputRef.current;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      // Clear what's typed first; with nothing typed, leave.
      if (q) {
        setQ("");
        inputRef.current?.focus();
      } else onEscape?.();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      items[inInput ? 0 : Math.min(items.length - 1, i + 1)]?.focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (i <= 0) inputRef.current?.focus();
      else items[i - 1]?.focus();
    } else if ((e.key === "Home" || e.key === "End") && !inInput && items.length) {
      e.preventDefault();
      items[e.key === "Home" ? 0 : items.length - 1]!.focus();
    } else if (e.key === "Enter" && inInput && first) {
      e.preventDefault();
      if (!busy) onPick(first.id);
    } else if (!inInput && e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) {
      // Typing on a place goes back to the search box.
      inputRef.current?.focus();
    }
  };

  const option = (s: RecordedScene) => (
    <PlaceButton
      key={s.id}
      id={optionId(s.id)}
      scene={s}
      onPick={onPick}
      here={s.id === currentId}
      busy={busy}
      active={s === first}
      option
      tabIndex={s.id === rover ? 0 : -1}
    />
  );

  return (
    <div onKeyDown={onKey} className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-1.5">
        <input
          ref={inputRef}
          type="search"
          role="combobox"
          aria-expanded={listShown}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={first ? optionId(first.id) : undefined}
          value={query}
          onChange={(e) => setQ(e.target.value)}
          onFocus={() => setTyping(true)}
          onBlur={() => setTyping(false)}
          placeholder="City or mood…"
          aria-label="Find a place by city, country or mood"
          className={`min-w-0 flex-1 rounded-md bg-white/80 px-2.5 py-1.5 text-sm text-stone-900 ring-1 ring-black/15 placeholder:text-stone-600 focus:bg-white ${PAPER_FOCUS} ${TOUCH}`}
        />
        <button
          type="button"
          onClick={surprise}
          aria-disabled={busy || undefined}
          aria-label="Somewhere else, at random"
          title="Somewhere else, at random"
          className={`flex size-9 shrink-0 items-center justify-center rounded-md text-lg ring-1 ring-black/15 transition hover:bg-black/5 aria-disabled:opacity-50 pointer-coarse:size-11 ${PAPER_FOCUS}`}
        >
          🎲
        </button>
      </div>
      <p aria-live="polite" className="sr-only">
        {announcement(q, results, first && card(first).short)}
      </p>
      {busy ? (
        <p role="status" className="px-1 pt-1.5 text-xs leading-snug">
          This room is still coming in. Pick a place once it&apos;s built.
        </p>
      ) : null}
      {groups && !showIdle ? <RegionJumps groups={groups} uid={uid} listRef={listRef} /> : null}
      {showIdle ? (
        idle
      ) : results?.length === 0 ? (
        <NoMatch q={q} busy={busy} noMatch={noMatch} />
      ) : (
        <ScrollFade boxRef={listRef} id={listId} role="listbox" aria-label="Places" className={`overscroll-auto ${listClassName}`}>
          {results ? (
            <div className="flex flex-col gap-1 pt-2">{results.map(option)}</div>
          ) : (
            <RegionList groups={groups!} uid={uid} option={option} />
          )}
        </ScrollFade>
      )}
    </div>
  );
}

/** What a screen reader hears as the search changes: how many places match, and what Enter opens. */
function announcement(q: string, results: readonly RecordedScene[] | null, enterOpens: string | undefined): string {
  if (!q) return "";
  if (!results?.length) return `No place matches ${q}.`;
  const count = `${results.length} ${results.length === 1 ? "place" : "places"}.`;
  return enterOpens ? `${count} Enter opens ${enterOpens}.` : count;
}

/** Jump to a region (the lobby's region links, in the picker). */
function RegionJumps({
  groups,
  uid,
  listRef,
}: {
  groups: readonly PlaceGroup<RecordedScene>[];
  uid: string;
  listRef: RefObject<HTMLDivElement | null>;
}) {
  return (
    <nav aria-label="Jump to a region" className="flex flex-wrap gap-1 pt-2">
      {groups.map((g) => (
        <button
          key={g.id}
          type="button"
          onClick={() =>
            listRef.current?.querySelector(`#${CSS.escape(`${uid}-${g.id}`)}`)?.scrollIntoView({ block: "start", behavior: "smooth" })
          }
          className={`rounded-full bg-black/5 px-2.5 py-0.5 text-xs font-semibold ring-1 ring-black/10 transition hover:bg-black/10 ${PAPER_FOCUS} ${TOUCH}`}
        >
          {g.title}
        </button>
      ))}
    </nav>
  );
}

/** A search that matches no place: say so, and offer to do something with the words. */
function NoMatch({ q, busy, noMatch }: { q: string; busy: boolean; noMatch: PlaceFinderProps["noMatch"] }) {
  return (
    <div className="flex flex-col items-start gap-2 px-1 py-3 text-[13px] leading-snug">
      <p>No place matches “{q}” yet.</p>
      <button
        type="button"
        aria-disabled={busy || undefined}
        onClick={() => {
          if (!busy) noMatch.run(q);
        }}
        className={`rounded-full bg-stone-900 px-3.5 py-1.5 text-sm font-semibold text-amber-50 transition hover:bg-stone-700 aria-disabled:opacity-40 ${PAPER_FOCUS} ${TOUCH}`}
      >
        {noMatch.label(q)}
      </button>
    </div>
  );
}

/** Every place by region, each region's name a heading the jump links scroll to. */
function RegionList({
  groups,
  uid,
  option,
}: {
  groups: readonly PlaceGroup<RecordedScene>[];
  uid: string;
  option: (s: RecordedScene) => ReactNode;
}) {
  return groups.map((g) => (
    <div key={g.id} id={`${uid}-${g.id}`} role="group" aria-labelledby={`${uid}-${g.id}-name`} className="scroll-mt-0">
      {/* Each region's name stays in view while its places scroll under it. */}
      <div
        id={`${uid}-${g.id}-name`}
        role="presentation"
        className="sticky top-0 z-10 bg-paper px-1 pb-1.5 pt-3 text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-muted"
      >
        {g.title}
      </div>
      <div className="flex flex-col gap-1">{g.scenes.map(option)}</div>
    </div>
  ));
}

// --- The top bar's place pill ---

const Caret = () => (
  <svg
    aria-hidden
    width="10"
    height="10"
    viewBox="0 0 10 10"
    className="ml-1 inline-block align-[-1px]"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.6"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M2 3.5 5 6.5 8 3.5" />
  </svg>
);

interface PlacePickerProps {
  scenes: readonly RecordedScene[];
  /** The quick scene playing, if the room is one. */
  currentId: string | null;
  /** The room is that scene, changed from the slip (picking it again starts it over). */
  changed: boolean;
  onPick: (id: string) => void;
  /** Put words on the request slip, open for writing (a search that matched no place). */
  onToSlip: (text: string) => void;
  /** A room is still building: you can look, but not go anywhere yet. */
  busy: boolean;
  /** The top bar's pill style. */
  className: string;
}

/**
 * The top bar's place pill and its menu. The menu hangs from the bar's left
 * edge (the wrapper isn't positioned), so it fits a phone's width. It closes
 * on Escape, a click outside, or focus leaving it, and gives focus back to the pill.
 * The menu is a native non-modal `<dialog>`: the room behind it stays usable,
 * and a click there closes it.
 */
export function PlacePicker({ scenes, currentId, changed, onPick, onToSlip, busy, className }: PlacePickerProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const card = useSceneCard();
  const current = scenes.find((s) => s.id === currentId);

  const close = (focusTrigger = true) => {
    setOpen(false);
    if (focusTrigger) triggerRef.current?.focus();
  };

  // Click outside closes it.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("pointerdown", onDown);
    return () => window.removeEventListener("pointerdown", onDown);
  }, [open]);

  // Shown as a layout effect: before paint, and before the search box (a child) takes focus in its own effect.
  useLayoutEffect(() => {
    if (open) dialogRef.current?.show();
  }, [open]);

  // Where you are is in view when it opens, even far down a long list.
  useEffect(() => {
    // Centred, so it's clear of the fade at the list's bottom edge.
    if (open) rootRef.current?.querySelector("[aria-current]")?.scrollIntoView({ block: "center" });
  }, [open]);

  const pick = (id: string) => {
    close();
    // The place you're in, unchanged, is already here: picking it just closes the menu.
    if (id !== currentId || changed) onPick(id);
  };

  const name = current ? card(current).short : null;
  // The spoken name starts with the words on the pill.
  const label = name
    ? `${name}${changed ? ", changed" : ""}${busy ? ", room building" : ""}, change place`
    : `Places${busy ? ", room building" : ""}`;

  return (
    <div
      ref={rootRef}
      // Shrinks before the top bar wraps: a long name ("Jerusalem · changed") ends in "…".
      className="min-w-0"
      onBlur={(e) => {
        // Tab past the end (or anywhere else) closes it.
        if (open && e.relatedTarget && !rootRef.current?.contains(e.relatedTarget as Node)) setOpen(false);
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={label}
        title={busy ? "Room building…" : undefined}
        onClick={() => (open ? close() : setOpen(true))}
        className={`${className} max-w-full`}
      >
        <span className="min-w-0 truncate">
          {current ? `${card(current).emoji} ${name}` : "🗺️ Places"}
          {changed && current ? <span className="opacity-[.92]"> · changed</span> : null}
        </span>
        {busy ? (
          <span aria-hidden className="ml-1.5 inline-block size-1.5 rounded-full bg-current align-middle motion-safe:animate-pulse" />
        ) : null}
        <Caret />
      </button>
      {open ? (
        <dialog
          ref={dialogRef}
          aria-label="Pick a place"
          tabIndex={-1}
          className="paper-menu add-menu absolute left-3 right-auto top-full z-[70] mt-1 flex w-[min(360px,calc(100vw-24px))] flex-col p-1.5 pt-[20px] outline-none"
        >
          <PlaceFinder
            scenes={scenes}
            currentId={currentId}
            busy={busy}
            onPick={pick}
            noMatch={{
              label: (q) => `✎ Write “${q}” on the slip`,
              run: (q) => {
                close(false);
                onToSlip(q);
              },
            }}
            onEscape={() => close()}
            autoFocus
            listClassName="-mx-1.5 mt-1 max-h-[min(58vh,460px)] px-1.5 pb-1"
          />
        </dialog>
      ) : null}
    </div>
  );
}
