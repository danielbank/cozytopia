"use client";

/**
 * Recently deleted: a quiet "Deleted" pill in the top bar. Its sheet lists
 * what left the wall, newest first. A sticky is one row; a whole move (a new
 * plan, a link's setup) is one row too. Bring back is the main action; Delete
 * is the quiet one, and it can be undone for a few seconds. Empty asks once,
 * with Keep where the button was. On a phone the sheet comes up from the
 * bottom, so every Bring back is in reach.
 */

import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { useStore } from "zustand";
import { PAPER } from "../paper";
import { useModal } from "../modal";
import {
  TRASH_DAYS,
  ago,
  emptyTrash,
  forgetTrashed,
  pruneTrash,
  restoreTrashed,
  trashRows,
  trashStore,
  unforget,
  type Row,
  type Trashed,
} from "./trash";
import { PHONE, REDUCED_MOTION_QUERY } from "../media";
import { UNDO_MS } from "../toast";
import { boardStore, useBoard } from "./store";
import { clearMyStickies } from "./actions";

const TrashIcon = () => (
  <svg
    aria-hidden
    width="14"
    height="14"
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M2.5 4.5h11M6 4.5V3h4v1.5M4 4.5l.7 9h6.6l.7-9M6.7 7v4.5M9.3 7v4.5" />
  </svg>
);

/** A brief warm ring round a sticky that just came back, so the eye finds it. */
function glow(ids: readonly string[]): void {
  if (matchMedia(REDUCED_MOTION_QUERY).matches) return;
  requestAnimationFrame(() =>
    ids.forEach((id) =>
      document
        .querySelector<HTMLElement>(`[data-sticky-id="${CSS.escape(id)}"]`)
        ?.animate([{ boxShadow: "0 0 0 0 rgba(251,191,36,.85)" }, { boxShadow: "0 0 0 12px rgba(251,191,36,0)" }], {
          duration: 1400,
          easing: "cubic-bezier(.16,1,.3,1)",
        }),
    ),
  );
}

/**
 * The sheet itself: a native modal `<dialog>`, so it sits above every layer,
 * keeps Tab inside, and hands focus back to the pill when it goes. Escape, or
 * a click beside it, closes it.
 */
function Sheet({
  sheetRef,
  id,
  at,
  onClose,
  children,
}: {
  sheetRef: RefObject<HTMLDialogElement | null>;
  id: string;
  at: CSSProperties;
  onClose: () => void;
  children: ReactNode;
}) {
  useModal(sheetRef);
  return (
    <dialog
      ref={sheetRef}
      id={id}
      aria-labelledby={`${id}-title`}
      className="paper-menu trash-sheet"
      style={at}
      // A click beside it (on the clear backdrop) closes it, the browser's own light dismiss.
      closedby="any"
      // Escape or a click beside it: React state closes it, so the dialog unmounts.
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      // The browser closed it itself (a second Escape can skip cancel): keep React in step. A close
      // event from a close-and-reopen (React's dev double effects) finds it open again, and is ignored.
      onClose={(e) => {
        if (!e.currentTarget.open) onClose();
      }}
    >
      {children}
    </dialog>
  );
}

const narrow = () => matchMedia(PHONE).matches;

export function TrashMenu({ className }: { className: string }) {
  const items = useStore(trashStore, (t) => t.items);
  /** Stickies on the wall now (not the request slip): what "Clear my stickies" would take down. */
  const onWall = useBoard((b) => b.stickies.filter((s) => s.kind !== "vibe").length);
  const rows = trashRows(items);
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(0);
  /** The last Delete, undoable for a few seconds. */
  const [gone, setGone] = useState<{ title: string; items: { item: Trashed; index: number }[] } | null>(null);
  /** What a screen reader hears after an action. */
  const [said, setSaid] = useState("");
  /** Where the sheet hangs: under the pill, opening leftward, or rightward when the pill is near the left edge. */
  const [at, setAt] = useState<CSSProperties>({});
  const triggerRef = useRef<HTMLButtonElement>(null);
  const sheetRef = useRef<HTMLDialogElement>(null);
  const undoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sheetId = useId();

  // Focus goes back to the pill as the dialog closes (see openSheet). Closing unmounts the sheet, so an open "Delete all?" is dropped with it.
  const close = () => setOpen(false);

  useEffect(
    () => () => {
      if (undoTimer.current) clearTimeout(undoTimer.current);
    },
    [],
  );

  const openSheet = () => {
    // pruneTrash reads the clock and returns the time it used.
    setNow(pruneTrash());
    setSaid("");
    // The dialog hands focus back to whatever had it, and Safari doesn't focus a clicked button: make it the pill.
    triggerRef.current?.focus();
    // The sheet is in the browser's top layer (above the landing bar and every other layer), placed by the pill.
    const r = triggerRef.current?.getBoundingClientRect();
    if (r) setAt(r.right < 360 ? { top: r.bottom + 8, left: r.left } : { top: r.bottom + 8, right: window.innerWidth - r.right });
    setOpen(true);
    requestAnimationFrame(() => sheetRef.current?.querySelector<HTMLElement>(".trash-act.is-main, .paper-menu-close")?.focus());
  };

  /** After a row leaves the list, focus goes to the next row's Bring back, else the close button. */
  const focusAfter = (index: number) =>
    requestAnimationFrame(() => {
      const mains = sheetRef.current?.querySelectorAll<HTMLElement>(".trash-list .trash-act.is-main");
      const next = mains?.length ? mains[Math.min(index, mains.length - 1)] : null;
      (next ?? sheetRef.current?.querySelector<HTMLElement>(".paper-menu-close"))?.focus();
    });

  const bringBack = (row: Row, index: number) => {
    const back = restoreTrashed(row.items.map((t) => t.sticky.id));
    if (!back.length) return;
    setSaid(back.length === 1 ? `Brought back “${row.title}”.` : `Brought back ${back.length} stickies.`);
    glow(back);
    // On a phone the sheet covers the wall: step aside so the sticky shows.
    if (narrow()) close();
    else focusAfter(index);
  };

  const deleteForever = (row: Row, index: number) => {
    const all = trashStore.getState().items;
    const doomed = row.items.map((item) => ({ item, index: all.findIndex((x) => x.sticky.id === item.sticky.id) }));
    forgetTrashed(row.items.map((t) => t.sticky.id));
    setGone({ title: row.title, items: doomed });
    setSaid(`Deleted “${row.title}” for good. Undo is at the top of the list for a few seconds.`);
    if (undoTimer.current) clearTimeout(undoTimer.current);
    undoTimer.current = setTimeout(() => setGone(null), UNDO_MS);
    focusAfter(index);
  };

  return (
    <div className="relative">
      <button
        ref={triggerRef}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-controls={open ? sheetId : undefined}
        aria-label="Deleted stickies"
        onClick={() => (open ? close() : openSheet())}
        className={className}
      >
        <TrashIcon />
        <span className="pill-word">Deleted</span>
      </button>
      {open ? (
        <Sheet sheetRef={sheetRef} id={sheetId} at={at} onClose={close}>
          <div className="paper-menu-head">
            <div className="paper-menu-row">
              <h2 id={`${sheetId}-title`} className="paper-menu-title">
                Recently deleted
              </h2>
              <button className="paper-menu-close" aria-label="Close" onClick={() => close()}>
                <svg
                  aria-hidden
                  width="14"
                  height="14"
                  viewBox="0 0 14 14"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                >
                  <path d="M3 3l8 8M11 3l-8 8" />
                </svg>
              </button>
            </div>
            <p className="paper-menu-sub">
              {rows.length
                ? `Bring one back, or delete it for good. Each waits ${TRASH_DAYS} days.`
                : "Stickies you delete wait here, so you can bring them back."}
            </p>
          </div>
          <p className="sr-only" aria-live="polite">
            {said}
          </p>
          {/* Where people look to delete everything: the same Clear as Fine-tune's, landing here to bring back. */}
          {onWall ? (
            <ClearBar
              count={onWall}
              onClear={() => {
                const n = clearMyStickies(boardStore);
                setSaid(n === 1 ? "Cleared 1 sticky." : `Cleared ${n} stickies.`);
                focusAfter(0);
              }}
            />
          ) : null}
          {gone ? (
            <UndoBar
              title={gone.title}
              onUndo={() => {
                unforget(gone.items);
                setSaid(`“${gone.title}” is back on the list.`);
                setGone(null);
              }}
            />
          ) : null}
          {rows.length ? (
            <>
              <ul className="trash-list">
                {rows.map((r, i) => (
                  <TrashRow key={r.key} row={r} now={now} onBringBack={() => bringBack(r, i)} onDelete={() => deleteForever(r, i)} />
                ))}
              </ul>
              <EmptyTrash
                count={items.length}
                onEmpty={() => {
                  emptyTrash();
                  setSaid("The trash is empty.");
                  focusAfter(0);
                }}
              />
            </>
          ) : null}
        </Sheet>
      ) : null}
    </div>
  );
}

/** "Clear my stickies": the stickies on the wall now, and the one way to take them all down. */
function ClearBar({ count, onClear }: { count: number; onClear: () => void }) {
  return (
    <div className="trash-clear">
      <span className="trash-when mr-auto">{count === 1 ? "1 sticky on the wall" : `${count} stickies on the wall`}</span>
      <button className="trash-act is-quiet" onClick={onClear}>
        Clear my stickies
      </button>
    </div>
  );
}

/** The last Delete, with its Undo, for a few seconds. */
function UndoBar({ title, onUndo }: { title: string; onUndo: () => void }) {
  return (
    <div className="trash-undo">
      <span className="trash-what">Deleted “{title}” for good</span>
      <button data-undo className="trash-act is-main" onClick={onUndo}>
        Undo
      </button>
    </div>
  );
}

/** One row of the list: a sticky, or a whole move's stickies stacked as one. */
function TrashRow({ row, now, onBringBack, onDelete }: { row: Row; now: number; onBringBack: () => void; onDelete: () => void }) {
  const s = row.items[0]!.sticky;
  const many = row.items.length > 1;
  return (
    <li className="trash-row">
      <span aria-hidden className={`trash-chip ${many ? "is-stack" : ""}`} style={{ background: PAPER[s.color]?.bg ?? PAPER.butter.bg }} />
      <span className="trash-what">
        <span className="trash-name">{row.title}</span>
        {row.preview ? <span className="trash-preview">{row.preview}</span> : null}
        <span className="trash-when">{ago(row.at, now)}</span>
      </span>
      <span className="trash-acts">
        <button className="trash-act is-main" aria-label={`Bring back “${row.title}”`} onClick={onBringBack}>
          {many ? "Bring all back" : "Bring back"}
        </button>
        <button className="trash-act is-quiet" aria-label={`Delete “${row.title}” for good`} onClick={onDelete}>
          Delete
        </button>
      </span>
    </li>
  );
}

/** Empty the trash, asked once: Keep takes Empty's place (and focus), so a second click keeps rather than deletes. */
function EmptyTrash({ count, onEmpty }: { count: number; onEmpty: () => void }) {
  const [asking, setAsking] = useState(false);
  const keepRef = useRef<HTMLButtonElement>(null);

  // The safe choice takes focus when Empty asks.
  useEffect(() => {
    if (asking) keepRef.current?.focus();
  }, [asking]);

  return (
    <div className="trash-foot">
      {asking ? (
        <>
          <span className="trash-when mr-auto">Delete all {count} for good?</span>
          <button
            className="trash-act is-quiet"
            onClick={() => {
              setAsking(false);
              onEmpty();
            }}
          >
            Delete all
          </button>
          <button ref={keepRef} className="trash-act is-main" onClick={() => setAsking(false)}>
            Keep
          </button>
        </>
      ) : (
        <button className="trash-act is-quiet" onClick={() => setAsking(true)}>
          Empty the trash
        </button>
      )}
    </div>
  );
}

/** The sheet's own parts; the paper itself is the shared paper menu. */
export const TRASH_CSS = `
/* A modal dialog in the top layer, placed under its pill; the browser's dialog box and dim backdrop are undone. */
.trash-sheet { position: fixed; inset: auto; margin: 0; padding: 0; border: 0; max-width: none; max-height: none; width: min(340px, calc(100vw - 24px)); }
.trash-sheet::backdrop { background: transparent; }
/* A phone: a sheet up from the bottom, full width, every row in reach. */
@media ${PHONE} {
  .trash-sheet {
    left: 12px !important; right: 12px !important; top: auto !important; width: auto;
    bottom: calc(env(safe-area-inset-bottom, 0px) + 12px);
    max-height: min(72vh, 560px); display: flex; flex-direction: column;
  }
}
.trash-list { max-height: min(60vh, 440px); overflow-y: auto; overscroll-behavior: contain; scrollbar-color: rgba(107,95,74,.45) transparent; scrollbar-width: thin; }
.trash-row { display: flex; align-items: flex-start; gap: 10px; padding: 10px 12px 10px 16px; border-bottom: 1px solid rgba(0,0,0,.05); }
.trash-chip { flex: none; width: 14px; height: 16px; margin-top: 2px; border-radius: 1px; box-shadow: 0 1px 1px rgba(0,0,0,.18); }
.trash-chip.is-stack { box-shadow: 0 1px 1px rgba(0,0,0,.18), 3px -3px 0 -1px var(--color-paper), 3px -3px 0 0 rgba(0,0,0,.14); }
.trash-what { display: flex; flex-direction: column; min-width: 0; flex: 1; }
.trash-name { font-size: 13px; font-weight: 600; line-height: 1.35; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.trash-preview { font-size: 12px; line-height: 1.4; color: #4f4a5c; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.trash-when { font-size: 11.5px; line-height: 1.4; color: #6b6478; font-variant-numeric: tabular-nums; }
.trash-acts { display: flex; flex-direction: column; align-items: flex-end; gap: 2px; flex: none; }
.trash-act { padding: 3px 6px; border-radius: 3px; font-size: 12px; line-height: 1.3; }
.trash-act.is-main { font-weight: 600; color: var(--color-ink-blue); }
.trash-act.is-quiet { color: #7a4a4a; }
.trash-act:hover { text-decoration: underline; text-underline-offset: 3px; background: rgba(43,74,139,.06); }
.trash-act:focus-visible { outline: 2px solid var(--color-ink-blue); outline-offset: 1px; }
@media (pointer: coarse) { .trash-act { min-height: 44px; } .paper-menu-close { min-height: 44px; min-width: 44px; } }
.trash-undo { display: flex; align-items: center; gap: 8px; padding: 8px 12px 8px 16px; background: rgba(43,74,139,.07); font-size: 12px; color: var(--color-ink); }
.trash-clear { display: flex; align-items: center; gap: 8px; padding: 6px 12px 6px 16px; border-bottom: 1px solid rgba(0,0,0,.08); }
.trash-foot { display: flex; align-items: center; justify-content: flex-end; gap: 8px; padding: 8px 12px 10px 16px; }
`;
