"use client";

/**
 * "Manage stickies": a small paper menu. The sticky kinds to add (Note and
 * Checklist open for writing; Timer lands ready to start; Countdown opens for
 * its dates; Table opens a size grid: hover or arrow keys to choose up to
 * 6 × 8, click or Enter to make it), then Tidy, which lines every sticky up
 * clear of the room (Undo in the notice). Tidy is also on Fine-tune.
 */

import { useEffect, useRef, useState } from "react";
import { StickiesIcon } from "../chromeIcons";
import { tidyBoard } from "./actions";
import { placementAvoid } from "./delivery";
import { boardStore } from "./store";
import { addSticky } from "./addSticky";
import { JAM_PLAYS } from "./JamSticky";
import { TABLE_MAX_COLS, TABLE_MAX_ROWS } from "./timer";

const ICONS = {
  note: "M3.5 2.5h9v8l-3 3h-6zM9.5 13.5v-3h3",
  checklist: "M2.5 3.5h3v3h-3zM3 5l.9.9L5.2 4.2M2.5 9.5h3v3h-3zM7.5 5h6M7.5 11h6",
  timer: "M8 14a5.5 5.5 0 1 0 0-11 5.5 5.5 0 0 0 0 11zM8 5.5V8.5l2 1.3M6.5 1.5h3",
  countdown: "M2.5 3.5h11v10h-11zM2.5 6.5h11M5.5 2v3M10.5 2v3M6 10h4",
  jam: "M2 4h12v8H2zM5 4v5M8 4v5M11 4v5M5 9v3M8 9v3M11 9v3",
  table: "M2.5 3h11v10h-11zM2.5 6.5h11M2.5 10h11M6.2 3v10M9.8 3v10",
  tidy: "M2.5 3.5h4v4h-4zM9.5 3.5h4v4h-4zM2.5 10.5h11M2.5 13h7",
  back: "M9.5 3.5 5 8l4.5 4.5",
} as const;

const Icon = ({ d }: { d: string }) => (
  <svg
    aria-hidden
    width="16"
    height="16"
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d={d} />
  </svg>
);

const ALL_ITEMS = [
  { id: "note", label: "Note", hint: "Write anything" },
  { id: "checklist", label: "Checklist", hint: "Tick things off" },
  { id: "timer", label: "Timer", hint: "Count down a study block" },
  { id: "countdown", label: "Countdown", hint: "Days until an exam" },
  { id: "jam", label: "Jam", hint: "Play along with the band" },
  { id: "table", label: "Table", hint: "Pick a size" },
] as const;

/** The Embedded Room can't play a Jam (see `JAM_PLAYS`), so it doesn't offer one. */
const ITEMS = ALL_ITEMS.filter((it) => JAM_PLAYS || it.id !== "jam");

export function AddStickyMenu({ className }: { className: string }) {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<"menu" | "table">("menu");
  const [size, setSize] = useState({ cols: 3, rows: 3 });
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const itemsRef = useRef<(HTMLButtonElement | null)[]>([]);
  const gridRef = useRef<HTMLDivElement>(null);

  const close = (focusTrigger = true) => {
    setOpen(false);
    setView("menu");
    if (focusTrigger) triggerRef.current?.focus();
  };

  // Click outside closes it.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) close(false);
    };
    window.addEventListener("pointerdown", onDown);
    return () => window.removeEventListener("pointerdown", onDown);
  }, [open]);

  // Focus follows the view: the first item, or the size grid.
  useEffect(() => {
    if (!open) return;
    if (view === "menu") itemsRef.current[0]?.focus();
    else gridRef.current?.focus();
  }, [open, view]);

  const choose = (id: (typeof ITEMS)[number]["id"]) => {
    if (id === "table") {
      setView("table");
      return;
    }
    addSticky({ kind: id });
    close(false);
  };
  const tidy = () => {
    tidyBoard(boardStore, window.innerWidth, window.innerHeight, placementAvoid());
    close(false);
  };
  const makeTable = () => {
    addSticky({ kind: "table", ...size });
    close(false);
  };

  const onMenuKey = (e: React.KeyboardEvent) => {
    const i = itemsRef.current.findIndex((el) => el === document.activeElement);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const n = ITEMS.length + 1; // the kinds, then Tidy
      itemsRef.current[(i + (e.key === "ArrowDown" ? 1 : n - 1)) % n]?.focus();
    } else if (e.key === "Escape") {
      e.preventDefault();
      close();
    }
  };

  const onGridKey = (e: React.KeyboardEvent) => {
    const step: Record<string, [number, number]> = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] };
    if (step[e.key]) {
      e.preventDefault();
      const [dc, dr] = step[e.key]!;
      setSize((s) => ({
        cols: Math.min(TABLE_MAX_COLS, Math.max(1, s.cols + dc)),
        rows: Math.min(TABLE_MAX_ROWS, Math.max(1, s.rows + dr)),
      }));
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      makeTable();
    } else if (e.key === "Escape" || e.key === "Backspace") {
      e.preventDefault();
      setView("menu");
    }
  };

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={triggerRef}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => (open ? close() : setOpen(true))}
        className={className}
      >
        <StickiesIcon />
        <span className="pill-word">Manage stickies</span>
      </button>
      {open ? (
        <div className="paper-menu add-menu absolute right-0 top-full z-[70] mt-2">
          <div className="paper-menu-head">
            <p className="paper-menu-title">Manage stickies</p>
          </div>
          <div className="add-menu-body">
            {view === "menu" ? (
              <div role="menu" aria-label="Manage stickies" onKeyDown={onMenuKey} className="flex flex-col">
                <p className="add-group" aria-hidden>
                  Add a sticky
                </p>
                {ITEMS.map((it, i) => (
                  <button
                    key={it.id}
                    ref={(el) => {
                      itemsRef.current[i] = el;
                    }}
                    role="menuitem"
                    onClick={() => choose(it.id)}
                    className="add-item"
                  >
                    <Icon d={ICONS[it.id]} />
                    <span className="flex flex-col items-start">
                      <span className="add-label">{it.label}</span>
                      <span className="add-hint">{it.hint}</span>
                    </span>
                  </button>
                ))}
                <hr className="add-sep" />
                <button
                  ref={(el) => {
                    itemsRef.current[ITEMS.length] = el;
                  }}
                  role="menuitem"
                  onClick={tidy}
                  className="add-item"
                >
                  <Icon d={ICONS.tidy} />
                  <span className="flex flex-col items-start">
                    <span className="add-label">Tidy the stickies</span>
                    <span className="add-hint">Line them up neatly</span>
                  </span>
                </button>
              </div>
            ) : (
              <div className="flex flex-col gap-2 p-1">
                <div className="flex items-center gap-2">
                  <button onClick={() => setView("menu")} aria-label="Back to sticky kinds" className="add-back">
                    <Icon d={ICONS.back} />
                  </button>
                  <span className="add-label">
                    Table: {size.cols} × {size.rows}
                  </span>
                </div>
                <div
                  ref={gridRef}
                  tabIndex={0}
                  role="slider"
                  aria-label="Table size"
                  aria-valuetext={`${size.cols} columns by ${size.rows} rows. Arrow keys change it; Enter makes the table.`}
                  aria-valuenow={size.cols * 10 + size.rows}
                  onKeyDown={onGridKey}
                  // A click anywhere on the grid makes the table at the size the pointer last hovered:
                  // the same as Enter, on the one control that owns both.
                  onClick={makeTable}
                  className="add-grid"
                  style={{ gridTemplateColumns: `repeat(${TABLE_MAX_COLS}, 22px)` }}
                >
                  {Array.from({ length: TABLE_MAX_ROWS }, (_, r) =>
                    Array.from({ length: TABLE_MAX_COLS }, (_, c) => (
                      <span
                        key={`${r}-${c}`}
                        onPointerEnter={() => setSize({ cols: c + 1, rows: r + 1 })}
                        className={`add-cell${c < size.cols && r < size.rows ? " is-on" : ""}${r === 0 ? " is-head" : ""}`}
                      />
                    )),
                  )}
                </div>
                <p className="add-hint">The first row is the header.</p>
              </div>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}

export const ADD_MENU_CSS = `
.add-menu { min-width: 240px; }
.add-menu-body { padding: 6px; }
.add-item { display: flex; align-items: center; gap: 10px; width: 100%; padding: 8px 10px; border-radius: 3px; text-align: left; color: var(--color-ink); }
.add-item:hover, .add-item:focus-visible { background: rgba(43,74,139,.1); outline: none; }
.add-item:focus-visible { box-shadow: inset 0 0 0 2px var(--color-ink-blue); }
.add-label { font-size: 13px; font-weight: 600; color: var(--color-ink); }
.add-hint { font-size: 12px; color: var(--color-ink-muted); }
.add-group { margin: 2px 10px 2px; font-size: 12px; font-weight: 600; color: var(--color-ink-muted); }
.add-sep { margin: 6px 4px; border: 0; border-top: 1px solid rgba(0,0,0,.1); }
.add-back { display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; border-radius: 999px; color: var(--color-ink); }
.add-back:hover, .add-back:focus-visible { background: rgba(43,74,139,.1); outline: none; }
.add-back:focus-visible { outline: 2px solid var(--color-ink-blue); outline-offset: 1px; }
.add-grid { display: grid; gap: 3px; padding: 4px; border-radius: 3px; outline: none; width: max-content; }
.add-grid:focus-visible { box-shadow: 0 0 0 2px var(--color-ink-blue); }
.add-cell { width: 22px; height: 18px; border: 1.5px solid rgba(43,74,139,.35); border-radius: 2px; background: #fff; cursor: pointer; }
.add-cell.is-head { border-bottom-width: 3px; }
.add-cell.is-on { background: rgba(43,74,139,.22); border-color: var(--color-ink-blue); }
`;
