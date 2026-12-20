"use client";

/**
 * Writing in a Note: the Formatting bar above the text, and the keys that help
 * (Enter continues a list, Tab nests it or walks a table, Cmd+B/I/K) plus
 * tables that tidy themselves when the caret leaves them.
 *
 * Every helper edit goes through `insertText`, so Cmd+Z undoes it in one step.
 */

import { useEffect, useRef, useState, type FocusEvent as ReactFocusEvent, type ReactNode, type RefObject } from "react";
import {
  backspace,
  currentHeading,
  cycleHeading,
  enter,
  indent,
  link,
  looksLikeUrl,
  tableStarter,
  toggleList,
  wrap,
  type Doc,
} from "./markdownEdit";
import { allTables, cellStarts, emptyRow, splitRow, tableAt, tableEnter, tidyTables, tidyWidth, type TableSpan } from "./tableText";
import { apply, blurStaysInSticky, docOf, revealCaret } from "./textareaEdit";
import { MATH } from "./math";

type Area = RefObject<HTMLTextAreaElement | null>;

const COARSE = typeof window !== "undefined" && !!window.matchMedia?.("(pointer: coarse)").matches;
const MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.userAgent);
const key = (k: string) => (MAC ? `⌘${k}` : `Ctrl+${k}`);

// ---------- tables ----------

/** How many monospace columns fit across the textarea, and one column's width. */
function measure(t: HTMLTextAreaElement) {
  const cs = getComputedStyle(t);
  const ctx = document.createElement("canvas").getContext("2d");
  if (!ctx) return { ch: 7, cols: 999 };
  ctx.font = `${cs.fontSize} ${cs.fontFamily}`;
  const ch = ctx.measureText("0".repeat(20)).width / 20;
  const inner = t.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
  return { ch, cols: Math.max(1, Math.floor(inner / ch)) };
}

type Fit = { w: number; maxW: number; grow: (w: number) => void };

/**
 * Pad a table when it fits, or when the sticky can grow to fit it (desktop,
 * up to `maxW`); otherwise compact it. Returns the tidied text and the width to grow to.
 */
function tidyFor(text: string, t: HTMLTextAreaElement, fit: Fit, max: number, only?: TableSpan) {
  const { ch, cols } = measure(t);
  let growTo = 0;
  const pad = (src: string) => {
    const need = tidyWidth(src);
    if (need <= cols) return true;
    const w = Math.ceil(fit.w + (need - cols + 3) * ch);
    if (fit.maxW > fit.w && w <= fit.maxW) {
      growTo = Math.max(growTo, w);
      return true;
    }
    return false;
  };
  const tidyIn = (s: string, p: (src: string) => boolean) => {
    if (!only) return tidyTables(s, p);
    const cur = tableAt(s, only.start);
    if (!cur) return s;
    return s.slice(0, cur.start) + tidyTables(s.slice(cur.start, cur.end), p) + s.slice(cur.end);
  };
  let out = tidyIn(text, pad);
  // Padding counts toward the character cap: compact instead when it wouldn't fit.
  if (out.length > max) {
    out = tidyIn(text, () => false);
    growTo = 0;
  }
  return { out, growTo };
}

// ---------- the keys ----------

export function useNoteEditing(
  area: Area,
  { enabled, max, fit, commit, onLink }: { enabled: boolean; max: number; fit: Fit; commit: (text: string) => void; onLink: () => void },
) {
  const latest = useRef({ max, fit, commit, onLink });
  useEffect(() => {
    latest.current = { max, fit, commit, onLink };
  });

  useEffect(() => {
    const t = area.current;
    if (!t || !enabled) return;
    const L = () => latest.current;
    const run = (f: (d: Doc) => Doc | null) => {
      const next = f(docOf(t));
      return next ? apply(t, next, L().max) : false;
    };

    // Tidy a table once the caret has left it.
    let inside: TableSpan | null = tableAt(t.value, t.selectionStart);
    const tidyLeft = (span: TableSpan) => {
      const { out, growTo } = tidyFor(t.value, t, L().fit, L().max, span);
      if (out !== t.value) {
        const d = docOf(t);
        const cur = tableAt(t.value, span.start);
        const shift = (p: number) => (cur && p > cur.end ? p + out.length - t.value.length : p);
        apply(t, { text: out, a: shift(d.a), b: shift(d.b) }, L().max);
      }
      if (growTo) L().fit.grow(growTo);
    };
    const onSelection = () => {
      if (document.activeElement !== t) return;
      const now = tableAt(t.value, t.selectionStart);
      if (inside && (!now || now.start !== inside.start)) {
        const left = inside;
        inside = null;
        tidyLeft(left);
        inside = tableAt(t.value, t.selectionStart);
        return;
      }
      inside = now;
    };

    /** Tab in a table: the next (or previous) cell; Tab in the last cell adds a row. */
    const tableTab = (back: boolean) => {
      const span = tableAt(t.value, t.selectionStart);
      if (!span) return false;
      const starts = cellStarts(t.value, span);
      const caret = t.selectionStart;
      const cellEnd = (p: number) => p + (/^(.*?) *(?<!\\)(\||$)/m.exec(t.value.slice(p))?.[1].length ?? 0);
      let idx = -1;
      starts.forEach((p, i) => p <= caret && (idx = i));
      const target = starts[idx + (back ? -1 : 1)];
      if (target !== undefined) {
        t.setSelectionRange(target, cellEnd(target));
        revealCaret(t);
        return true;
      }
      if (back) return true;
      const n = splitRow(t.value.slice(span.start, t.value.indexOf("\n", span.start))).length;
      const row = "\n" + emptyRow(n);
      apply(t, { text: t.value.slice(0, span.end) + row + t.value.slice(span.end), a: span.end + 3, b: span.end + 3 }, L().max);
      return true;
    };

    const onEnter = () => {
      // In a table, Enter adds a row (or leaves it from an empty row).
      if (t.selectionStart === t.selectionEnd) {
        const span = tableAt(t.value, t.selectionStart);
        const row = tableEnter(t.value, t.selectionStart);
        if (span && row) {
          apply(t, { text: row.text, a: row.caret, b: row.caret }, L().max);
          // Left it from an empty row: tidy now rather than wait for the selection event.
          if (!tableAt(t.value, t.selectionStart)) {
            inside = null;
            tidyLeft(span);
          }
          return true;
        }
      }
      const next = enter(docOf(t));
      if (!next) return false;
      if (apply(t, next, L().max)) return true;
      // Over the cap: just the newline if it fits, else nothing.
      const d = docOf(t);
      apply(t, { text: t.value.slice(0, d.a) + "\n" + t.value.slice(d.b), a: d.a + 1, b: d.a + 1 }, L().max);
      return true;
    };

    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && !e.altKey && !e.shiftKey) {
        const k = e.key.toLowerCase();
        const f = k === "b" ? () => run((d) => wrap(d, "**")) : k === "i" ? () => run((d) => wrap(d, "*")) : k === "k" ? L().onLink : null;
        if (f) {
          e.preventDefault();
          f();
        }
        return;
      }
      if (mod || e.altKey) return;
      if (e.key === "Enter" && e.shiftKey) {
        // A plain line. Written here: the browser reports it as the same input as Enter.
        e.preventDefault();
        const d = docOf(t);
        apply(t, { text: t.value.slice(0, d.a) + "\n" + t.value.slice(d.b), a: d.a + 1, b: d.a + 1 }, L().max);
      } else if (e.key === "Enter") {
        if (onEnter()) e.preventDefault();
      } else if (e.key === "Tab") {
        if (tableTab(e.shiftKey) || run((d) => indent(d, e.shiftKey))) e.preventDefault();
      } else if (e.key === "Backspace" && !e.shiftKey) {
        if (run(backspace)) e.preventDefault();
      }
    };

    // Soft keyboards often send Enter and Backspace only as input events.
    const onBeforeInput = (e: InputEvent) => {
      if (e.isComposing) return;
      if (e.inputType === "insertLineBreak" || e.inputType === "insertParagraph") {
        if (onEnter()) e.preventDefault();
      } else if (e.inputType === "deleteContentBackward") {
        if (run(backspace)) e.preventDefault();
      }
    };

    // Pasting a link over selected text makes a markdown link.
    const onPaste = (e: ClipboardEvent) => {
      const url = e.clipboardData?.getData("text/plain").trim() ?? "";
      if (t.selectionStart === t.selectionEnd || !looksLikeUrl(url)) return;
      e.preventDefault();
      const d = docOf(t);
      run(() => link(d, d.text.slice(d.a, d.b), url));
    };

    // Done: tidy every table before editing ends (blur fires before React's onBlur).
    const onBlur = (e: FocusEvent) => {
      if ((e.relatedTarget as HTMLElement | null)?.closest?.(".sticky-paper")) return; // the link popover
      if (!allTables(t.value).length) return;
      const { out, growTo } = tidyFor(t.value, t, L().fit, L().max);
      if (out !== t.value) L().commit(out);
      if (growTo) L().fit.grow(growTo);
    };

    document.addEventListener("selectionchange", onSelection);
    t.addEventListener("keydown", onKey);
    t.addEventListener("beforeinput", onBeforeInput);
    t.addEventListener("paste", onPaste);
    t.addEventListener("blur", onBlur);
    return () => {
      document.removeEventListener("selectionchange", onSelection);
      t.removeEventListener("keydown", onKey);
      t.removeEventListener("beforeinput", onBeforeInput);
      t.removeEventListener("paste", onPaste);
      t.removeEventListener("blur", onBlur);
    };
  }, [area, enabled]);
}

// ---------- the Formatting bar ----------

const ICON = {
  link: "M6.5 9.5l3-3M7 4.5l1-1a2.5 2.5 0 0 1 3.5 3.5l-1 1M9 11.5l-1 1A2.5 2.5 0 0 1 4.5 9l1-1",
  bullet: "M6.5 4.5h7M6.5 8h7M6.5 11.5h7M3 4.5h.01M3 8h.01M3 11.5h.01",
  number: "M7 4.5h6.5M7 8h6.5M7 11.5h6.5M2.5 3.5h1v3M2.5 9.5h1.5l-1.5 2h1.5",
  check: "M2.5 3.5h3v3h-3zM2.5 9.5h3v3h-3zM3.2 11l.8.8 1.4-1.6M8 5h5.5M8 11h5.5",
  indent: "M7 4.5h6.5M7 8h6.5M7 11.5h6.5M2.5 5.5 5 8l-2.5 2.5",
  outdent: "M7 4.5h6.5M7 8h6.5M7 11.5h6.5M5 5.5 2.5 8 5 10.5",
  table: "M2.5 3.5h11v9h-11zM2.5 6.5h11M2.5 9.5h11M7.5 3.5v9",
  more: "M3.5 8h.01M8 8h.01M12.5 8h.01",
} as const;
const Icon = ({ d }: { d: string }) => (
  <svg
    aria-hidden
    width="14"
    height="14"
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.6"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d={d} />
  </svg>
);
const Letter = ({ c, style }: { c: string; style?: React.CSSProperties }) => (
  <span aria-hidden className="font-sans text-[13px] leading-none" style={style}>
    {c}
  </span>
);

/** Presses act on pointerdown and keep the text focused (a blur would end editing); click is for the keyboard. */
function press(onPress: () => void) {
  return {
    onPointerDown: (e: React.PointerEvent) => {
      e.preventDefault();
      e.stopPropagation();
      onPress();
    },
    onClick: (e: React.MouseEvent) => e.detail === 0 && onPress(),
  };
}

type Action = {
  id: string;
  label: string;
  shortcut?: string;
  hint?: string;
  icon: ReactNode;
  run: () => void;
  active?: boolean;
  rank: number;
  group: number;
};

/** Re-render when the caret moves, so H shows the current line's level. */
function useCaretTick() {
  const [, set] = useState(0);
  useEffect(() => {
    const bump = () => set((n) => n + 1);
    document.addEventListener("selectionchange", bump);
    return () => document.removeEventListener("selectionchange", bump);
  }, []);
}

export function FormattingBar({ area, max, onLink }: { area: Area; max: number; onLink: () => void }) {
  useCaretTick();
  const row = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [more, setMore] = useState(false);
  useEffect(() => {
    const el = row.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const t = area.current;
  const run = (f: (d: Doc) => Doc | null) => () => {
    const el = area.current;
    const next = el && f(docOf(el));
    if (el && next) apply(el, next, max);
  };
  const h = t ? currentHeading(docOf(t)) : 0;
  // Lower rank stays on the row longest; Table always lives under ⋯.
  const actions: Action[] = [
    {
      id: "bold",
      rank: 0,
      group: 0,
      label: "Bold",
      shortcut: key("B"),
      run: run((d) => wrap(d, "**")),
      icon: <Letter c="B" style={{ fontWeight: 800 }} />,
    },
    {
      id: "italic",
      rank: 1,
      group: 0,
      label: "Italic",
      shortcut: key("I"),
      run: run((d) => wrap(d, "*")),
      icon: <Letter c="I" style={{ fontStyle: "italic", fontFamily: "Georgia, serif" }} />,
    },
    ...(MATH
      ? [
          {
            id: "math",
            rank: 10,
            group: 0,
            label: "Math or chemistry",
            hint: "LaTeX, e.g. \\frac{1}{2} or \\ce{H2O}",
            run: run((d) => wrap(d, "$$")),
            icon: <Letter c="∑" style={{ fontFamily: "Georgia, serif" }} />,
          },
        ]
      : []),
    {
      id: "strike",
      rank: 9,
      group: 0,
      label: "Strikethrough",
      run: run((d) => wrap(d, "~~")),
      icon: <Letter c="S" style={{ textDecoration: "line-through" }} />,
    },
    {
      id: "heading",
      rank: 2,
      group: 0,
      label: h ? `Heading ${h}, press for ${h === 4 ? "plain text" : `heading ${h + 1}`}` : "Heading, press again for smaller",
      run: run(cycleHeading),
      active: h > 0,
      icon: <Letter c={h ? `H${h}` : "H"} style={{ fontWeight: 700 }} />,
    },
    { id: "link", rank: 6, group: 0, label: "Link", shortcut: key("K"), run: onLink, icon: <Icon d={ICON.link} /> },
    { id: "bullet", rank: 4, group: 1, label: "Bulleted list", run: run((d) => toggleList(d, "bullet")), icon: <Icon d={ICON.bullet} /> },
    { id: "number", rank: 7, group: 1, label: "Numbered list", run: run((d) => toggleList(d, "number")), icon: <Icon d={ICON.number} /> },
    { id: "check", rank: 3, group: 1, label: "Checklist", run: run((d) => toggleList(d, "check")), icon: <Icon d={ICON.check} /> },
    ...(COARSE
      ? [
          { id: "outdent", rank: 5, group: 2, label: "Outdent", run: run((d) => indent(d, true)), icon: <Icon d={ICON.outdent} /> },
          { id: "indent", rank: 5.5, group: 2, label: "Indent", run: run((d) => indent(d, false)), icon: <Icon d={ICON.indent} /> },
        ]
      : []),
    {
      id: "table",
      rank: 99,
      group: 3,
      label: "Table",
      hint: "Enter: new row · Esc to finish",
      run: run(tableStarter),
      icon: <Icon d={ICON.table} />,
    },
  ];

  const btn = COARSE ? 37 : 25;
  const onRow = actions.filter((a) => a.id !== "table");
  const slots = width ? Math.max(3, Math.min(onRow.length, Math.floor((width - btn) / btn))) : onRow.length;
  const shown = new Set(
    [...onRow]
      .sort((x, y) => x.rank - y.rank)
      .slice(0, slots)
      .map((x) => x.id),
  );
  const visible = onRow.filter((a) => shown.has(a.id));
  const hidden = actions.filter((a) => !shown.has(a.id));
  const tip = (a: Action) => (a.shortcut ? `${a.label} (${a.shortcut})` : a.label);

  return (
    <div
      ref={row}
      role="toolbar"
      aria-label="Formatting"
      className="note-bar relative -mx-1 mb-1.5 flex flex-nowrap items-center gap-px pb-1"
    >
      {visible.map((a, i) => (
        <span key={a.id} className="contents">
          {i > 0 && a.group !== visible[i - 1].group && visible.length === onRow.length ? (
            <span className="note-bar-sep" aria-hidden />
          ) : null}
          <button
            type="button"
            title={tip(a)}
            aria-label={tip(a)}
            aria-pressed={a.id === "heading" ? a.active : undefined}
            {...press(a.run)}
            className={`note-bar-btn ${a.active ? "is-on" : ""}`}
          >
            {a.icon}
          </button>
        </span>
      ))}
      <button
        type="button"
        title="More formatting"
        aria-label="More formatting"
        aria-expanded={more}
        {...press(() => setMore((m) => !m))}
        className={`note-bar-btn ml-auto ${more ? "is-on" : ""}`}
      >
        <Icon d={ICON.more} />
      </button>
      {more ? (
        <div
          role="menu"
          aria-label="More formatting"
          onPointerDown={(e) => e.stopPropagation()}
          className="absolute right-0 top-full z-30 mt-1 w-56 rounded-lg bg-white p-1 text-stone-800 shadow-lg ring-1 ring-black/10"
        >
          {hidden.map((a) => (
            <button
              key={a.id}
              type="button"
              role="menuitem"
              {...press(() => {
                setMore(false);
                a.run();
              })}
              className="note-bar-row flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-[12.5px]"
            >
              <span className="flex w-5 justify-center">{a.icon}</span>
              <span className="flex-1">{a.label}</span>
              {a.shortcut || a.hint ? <span className="text-[10.5px] opacity-60">{a.shortcut ?? a.hint}</span> : null}
            </button>
          ))}
        </div>
      ) : null}
      <style>{BAR_CSS}</style>
    </div>
  );
}

// ---------- the link popover ----------

export function LinkPopover({
  area,
  sel,
  max,
  onClose,
  onDone,
}: {
  area: Area;
  sel: { a: number; b: number };
  max: number;
  onClose: () => void;
  onDone: () => void;
}) {
  const picked = (area.current?.value ?? "").slice(sel.a, sel.b);
  const isUrl = looksLikeUrl(picked);
  const [text, setText] = useState(isUrl ? "" : picked);
  const [url, setUrl] = useState(isUrl ? picked.trim() : "");
  const urlRef = useRef<HTMLInputElement>(null);
  const textRef = useRef<HTMLInputElement>(null);
  useEffect(() => (picked && !isUrl ? urlRef : textRef).current?.focus(), [picked, isUrl]);
  const back = () => {
    onClose();
    area.current?.focus();
    area.current?.setSelectionRange(sel.a, sel.b);
  };
  const submit = () => {
    const t = area.current;
    if (!url.trim() || !t) return back();
    onClose();
    t.focus();
    apply(t, link({ text: t.value, a: sel.a, b: sel.b }, text.trim(), url.trim()), max);
  };
  // Leaving the popover for somewhere outside the sticky ends editing, as the text's own blur does.
  const blur = (e: ReactFocusEvent) => {
    if (!blurStaysInSticky(e)) {
      onClose();
      onDone();
    }
  };
  return (
    <form
      aria-label="Add a link"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          back();
        }
      }}
      onPointerDown={(e) => e.stopPropagation()}
      className="absolute left-3 top-11 z-30 flex w-60 max-w-[calc(100%-1.5rem)] flex-col gap-1.5 rounded-lg bg-white p-2.5 text-stone-800 shadow-lg ring-1 ring-black/10"
    >
      <label className="flex flex-col gap-0.5 text-[11px] font-medium text-stone-600">
        Text
        <input
          ref={textRef}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={blur}
          placeholder="What the link says"
          className="note-link-input"
        />
      </label>
      <label className="flex flex-col gap-0.5 text-[11px] font-medium text-stone-600">
        Link
        <input
          ref={urlRef}
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          onBlur={blur}
          type="url"
          inputMode="url"
          placeholder="https://…"
          className="note-link-input"
        />
      </label>
      <div className="mt-1 flex justify-end gap-1.5">
        <button type="button" onBlur={blur} onClick={back} className="rounded-md px-2.5 py-1 text-[12px] text-stone-600 hover:bg-stone-100">
          Cancel
        </button>
        <button
          type="submit"
          onBlur={blur}
          className="rounded-md bg-stone-800 px-2.5 py-1 text-[12px] font-medium text-white hover:bg-stone-700"
        >
          Add link
        </button>
      </div>
    </form>
  );
}

const BAR_CSS = `
.note-bar { border-bottom: 1px solid rgba(0,0,0,.09); }
.note-bar-btn { display: flex; height: 24px; min-width: 24px; flex-shrink: 0; align-items: center; justify-content: center; border-radius: 6px; padding: 0 4px; color: inherit; opacity: .78; transition: background-color .12s, opacity .12s; }
.note-bar-btn:hover { opacity: 1; background: rgba(0,0,0,.07); }
.note-bar-btn.is-on { opacity: 1; background: rgba(0,0,0,.11); }
.note-bar-btn:focus-visible, .note-bar-row:focus-visible { outline: 2px solid currentColor; outline-offset: 1px; }
.note-bar-sep { width: 1px; height: 16px; margin: 0 3px; background: currentColor; opacity: .18; flex-shrink: 0; }
.note-bar-row:hover { background: rgba(0,0,0,.07); }
.note-link-input { font: 400 13px/1.3 ui-sans-serif, system-ui, sans-serif; color: #292524; padding: 5px 7px; border-radius: 6px; box-shadow: inset 0 0 0 1px rgba(0,0,0,.18); outline: none; }
.note-link-input:focus { box-shadow: inset 0 0 0 2px #57534e; }
@media (pointer: coarse) { .note-bar-btn { height: 36px; min-width: 36px; } .note-bar-row { padding-block: 8px; } }
`;
