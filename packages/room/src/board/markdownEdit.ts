/**
 * The Note editor's markdown helpers, as pure functions over the text and its
 * selection. Each returns the whole new text and selection (or null to let the
 * browser do its usual thing); the editor turns that into one undoable edit.
 */

export type Doc = { text: string; a: number; b: number };

// ---------- lines ----------

type Line = { i: number; start: number; end: number; text: string };

function lines(text: string): Line[] {
  const out: Line[] = [];
  let start = 0;
  text.split("\n").forEach((t, i) => {
    out.push({ i, start, end: start + t.length, text: t });
    start += t.length + 1;
  });
  return out;
}
const lineAt = (ls: Line[], pos: number) => ls.find((l) => pos >= l.start && pos <= l.end) ?? ls[ls.length - 1];

// ---------- list items ----------

type Item = {
  indent: number;
  kind: "bullet" | "check" | "number" | "quote";
  bullet: string; // - * +
  num: number;
  delim: string; // . )
  /** Indent plus marker: where the item's text starts. */
  col: number;
  content: string;
};

const ITEM = /^( *)(?:([-*+]) \[([ xX])\] |([-*+]) |(\d{1,9})([.)]) |(>) ?)/;

function parseItem(line: string): Item | null {
  const m = ITEM.exec(line);
  if (!m) return null;
  const indent = m[1].length;
  const col = m[0].length;
  const content = line.slice(col);
  if (m[2]) return { indent, kind: "check", bullet: m[2], num: 0, delim: "", col, content };
  if (m[4]) return { indent, kind: "bullet", bullet: m[4], num: 0, delim: "", col, content };
  if (m[5]) return { indent, kind: "number", bullet: "", num: Number(m[5]), delim: m[6], col, content };
  return { indent, kind: "quote", bullet: "", num: 0, delim: "", col, content };
}

function marker(it: Pick<Item, "kind" | "bullet" | "num" | "delim">): string {
  if (it.kind === "check") return `${it.bullet} [ ] `;
  if (it.kind === "bullet") return `${it.bullet} `;
  if (it.kind === "number") return `${it.num}${it.delim} `;
  return "> ";
}

const isList = (it: Item | null): it is Item => !!it && it.kind !== "quote";

/** The nearest list item above line `i` whose indent is below `indent` (its parent). */
function parentOf(ls: Line[], i: number, indent: number): Item | null {
  for (let j = i - 1; j >= 0; j--) {
    const it = parseItem(ls[j].text);
    if (!ls[j].text.trim()) return null;
    if (isList(it) && it.indent < indent) return it;
  }
  return null;
}

/** The nearest list item above line `i` at exactly `indent`, stopping at a shallower item or a blank line. */
function siblingAbove(ls: Line[], i: number, indent: number): Item | null {
  for (let j = i - 1; j >= 0; j--) {
    if (!ls[j].text.trim()) return null;
    const it = parseItem(ls[j].text);
    if (!isList(it)) continue;
    if (it.indent === indent) return it;
    if (it.indent < indent) return null;
  }
  return null;
}

/**
 * Renumber the numbered items after line `i` at the same indent, so they count
 * on from line `i`'s number. Only when they were already in sequence among
 * themselves (a list deliberately numbered otherwise is left alone).
 */
function renumberAfter(text: string, i: number): string {
  const ls = lines(text);
  const head = parseItem(ls[i]?.text ?? "");
  if (!head || head.kind !== "number") return text;
  const sibs: { line: Line; it: Item }[] = [];
  for (let j = i + 1; j < ls.length; j++) {
    if (!ls[j].text.trim()) break;
    const it = parseItem(ls[j].text);
    if (!isList(it)) {
      if (/^ /.test(ls[j].text)) continue; // a continuation line
      break;
    }
    if (it.indent > head.indent) continue;
    if (it.indent < head.indent || it.kind !== "number") break;
    sibs.push({ line: ls[j], it });
  }
  if (!sibs.length) return text;
  for (let k = 1; k < sibs.length; k++) if (sibs[k].it.num !== sibs[k - 1].it.num + 1) return text;
  let out = text;
  for (let k = sibs.length - 1; k >= 0; k--) {
    const { line, it } = sibs[k];
    const want = head.num + 1 + k;
    if (want === it.num) continue;
    const from = line.start + it.indent;
    out = out.slice(0, from) + `${want}${it.delim} ` + out.slice(from + String(it.num).length + 2);
  }
  return out;
}

function replaceLine(text: string, l: Line, next: string) {
  return text.slice(0, l.start) + next + text.slice(l.end);
}

// ---------- Enter ----------

/** Enter in a list or quote: continue it, or leave it on an empty item. Null: an ordinary newline. */
export function enter(d: Doc): Doc | null {
  const text = d.text.slice(0, d.a) + d.text.slice(d.b);
  const caret = d.a;
  const ls = lines(text);
  const l = lineAt(ls, caret);
  const it = parseItem(l.text);
  if (!it || caret < l.start + it.col) return null;

  if (!it.content.trim()) {
    // An empty item: a nested one outdents a level first; a top-level one leaves the list.
    if (isList(it) && it.indent > 0) {
      const parent = parentOf(ls, l.i, it.indent);
      const indent = parent?.indent ?? 0;
      const sib = siblingAbove(ls, l.i, indent);
      const num = it.kind === "number" ? (sib?.kind === "number" ? sib.num + 1 : 1) : 0;
      const next = " ".repeat(indent) + marker({ ...it, num });
      const out = replaceLine(text, l, next);
      return { text: renumberAfter(out, l.i), a: l.start + next.length, b: l.start + next.length };
    }
    const out = replaceLine(text, l, "");
    return { text: out, a: l.start, b: l.start };
  }

  const nextItem = { ...it, num: it.num + 1 };
  const ins = "\n" + " ".repeat(it.indent) + marker(nextItem);
  const rest = text.slice(caret).replace(/^ +/, "");
  const restOfLine = text.slice(caret, l.end);
  const out = text.slice(0, caret) + ins + (restOfLine.trim() ? rest : text.slice(l.end));
  const pos = caret + ins.length;
  return { text: renumberAfter(out, l.i + 1), a: pos, b: pos };
}

// ---------- Backspace ----------

/** Backspace right after a bare marker: outdent a nested one, otherwise remove the marker. */
export function backspace(d: Doc): Doc | null {
  if (d.a !== d.b) return null;
  const ls = lines(d.text);
  const l = lineAt(ls, d.a);
  const it = parseItem(l.text);
  if (!it || it.content.length || d.a !== l.end) return null;
  if (isList(it) && it.indent > 0) {
    const parent = parentOf(ls, l.i, it.indent);
    const indent = parent?.indent ?? 0;
    const sib = siblingAbove(ls, l.i, indent);
    const num = it.kind === "number" ? (sib?.kind === "number" ? sib.num + 1 : 1) : 0;
    const next = " ".repeat(indent) + marker({ ...it, num });
    return { text: replaceLine(d.text, l, next), a: l.start + next.length, b: l.start + next.length };
  }
  return { text: replaceLine(d.text, l, ""), a: l.start, b: l.start };
}

// ---------- Tab / Shift+Tab ----------

/** Indent (or outdent) the list items the selection touches. Null: not in a list (Tab moves focus). */
export function indent(d: Doc, out: boolean): Doc | null {
  const ls = lines(d.text);
  const first = lineAt(ls, d.a).i;
  const last = lineAt(ls, Math.max(d.a, d.b - (d.b > d.a && d.text[d.b - 1] === "\n" ? 1 : 0))).i;
  if (!ls.slice(first, last + 1).some((l) => isList(parseItem(l.text)))) return null;

  let text = d.text;
  let a = d.a;
  let b = d.b;
  for (let i = first; i <= last; i++) {
    const cur = lines(text);
    const l = cur[i];
    const it = parseItem(l.text);
    if (!isList(it)) continue;
    let ind: number;
    let num = it.num;
    if (out) {
      if (it.indent === 0) continue;
      const parent = parentOf(cur, i, it.indent);
      ind = parent?.indent ?? 0;
      const sib = siblingAbove(cur, i, ind);
      if (it.kind === "number") num = sib?.kind === "number" ? sib.num + 1 : 1;
    } else {
      // Under the item above: to its text column (2 spaces under "- ", 3 under "1. ").
      let above: Item | null = null;
      for (let j = i - 1; j >= 0 && cur[j].text.trim(); j--) {
        const x = parseItem(cur[j].text);
        if (isList(x) && x.indent <= it.indent) {
          above = x;
          break;
        }
      }
      if (!above) continue;
      ind = above.indent === it.indent ? above.col : Math.max(above.col, it.indent);
      if (ind === it.indent) continue;
      const sib = siblingAbove(cur, i, ind);
      if (it.kind === "number") num = sib?.kind === "number" ? sib.num + 1 : 1;
    }
    const next = " ".repeat(ind) + marker({ ...it, num }) + it.content;
    const delta = next.length - l.text.length;
    text = replaceLine(text, l, next);
    const shift = (p: number) => (p > l.start ? Math.max(l.start, p + delta) : p);
    a = shift(a);
    b = shift(b);
  }
  if (text === d.text) return { ...d };
  return { text, a, b };
}

// ---------- the Formatting bar ----------

/** Wrap the selection in `m` (or put the caret between two), or unwrap it if it's already wrapped. */
export function wrap(d: Doc, m: string): Doc {
  const { text, a, b } = d;
  const n = m.length;
  // How many asterisks touch the selection on each side: 1 or 3 means italic, 2 or 3 bold.
  const run = (from: number, step: 1 | -1) => {
    let k = 0;
    while (text[from + k * step] === "*") k++;
    return k;
  };
  const wrapped =
    m === "*"
      ? run(a - 1, -1) % 2 === 1 && run(b, 1) % 2 === 1
      : m === "**"
        ? run(a - 1, -1) >= 2 && run(b, 1) >= 2
        : text.slice(a - n, a) === m && text.slice(b, b + n) === m;
  if (wrapped) {
    return { text: text.slice(0, a - n) + text.slice(a, b) + text.slice(b + n), a: a - n, b: b - n };
  }
  const sel = text.slice(a, b);
  if (sel.length > 2 * n && sel.startsWith(m) && sel.endsWith(m)) {
    return { text: text.slice(0, a) + sel.slice(n, -n) + text.slice(b), a, b: b - 2 * n };
  }
  return { text: text.slice(0, a) + m + sel + m + text.slice(b), a: a + n, b: b + n };
}

function mapLines(d: Doc, f: (ls: string[]) => string[]): Doc {
  const ls = lines(d.text);
  const l0 = lineAt(ls, d.a);
  const l1 = lineAt(ls, d.b);
  const src = d.text.slice(l0.start, l1.end);
  const next = f(src.split("\n")).join("\n");
  const text = d.text.slice(0, l0.start) + next + d.text.slice(l1.end);
  return d.a === d.b ? { text, a: l0.start + next.length, b: l0.start + next.length } : { text, a: l0.start, b: l0.start + next.length };
}

const headingLevel = (line: string) => /^(#{1,6}) /.exec(line)?.[1].length ?? 0;
export const currentHeading = (d: Doc) => headingLevel(lineAt(lines(d.text), d.a).text);

/** H: plain → H1 → H2 → H3 → H4 → plain, on the selected lines. */
export function cycleHeading(d: Doc): Doc {
  const next = (currentHeading(d) + 1) % 5;
  return mapLines(d, (ls) => ls.map((l) => (next ? "#".repeat(next) + " " : "") + l.replace(/^#{1,6} /, "")));
}

const LIST_RE = { bullet: /^ *[-*+] (?!\[[ xX]\] )/, number: /^ *\d{1,9}[.)] /, check: /^ *[-*+] \[[ xX]\] / } as const;
const ANY = /^( *)(?:[-*+] \[[ xX]\] |[-*+] |\d{1,9}[.)] )/;

/** Turn the selected lines into a list of that kind, or back to plain lines if they already are. */
export function toggleList(d: Doc, kind: keyof typeof LIST_RE): Doc {
  return mapLines(d, (ls) => {
    const body = ls.filter((l) => l.trim());
    if (body.length && body.every((l) => LIST_RE[kind].test(l))) return ls.map((l) => l.replace(ANY, "$1"));
    let n = 0;
    return ls.map((l) => {
      if (!l.trim() && ls.length > 1) return l;
      const bare = l.replace(ANY, "$1");
      const ind = /^ */.exec(bare)![0];
      const mk = kind === "bullet" ? "- " : kind === "check" ? "- [ ] " : `${++n}. `;
      return ind + mk + bare.slice(ind.length);
    });
  });
}

/** `[text](url)` in place of the selection. */
export function link(d: Doc, text: string, url: string): Doc {
  const md = `[${text || url}](${url})`;
  const t = d.text.slice(0, d.a) + md + d.text.slice(d.b);
  return { text: t, a: d.a + md.length, b: d.a + md.length };
}

export const looksLikeUrl = (s: string) => /^https?:\/\/\S+$/.test(s.trim());

/** A two-column table on a fresh line, with the first heading selected. */
export function tableStarter(d: Doc): Doc {
  const { text, a } = d;
  const lineStart = text.lastIndexOf("\n", a - 1) + 1;
  const before = text.slice(lineStart, a).trim() ? "\n\n" : lineStart > 0 && text[lineStart - 2] !== "\n" ? "\n" : "";
  const after = text.slice(d.b).startsWith("\n") || d.b === text.length ? "" : "\n";
  const md = `${before}| Column | Column |\n| ------ | ------ |\n|        |        |${after}`;
  const first = a + before.length + 2;
  return { text: text.slice(0, a) + md + text.slice(d.b), a: first, b: first + "Column".length };
}

/** The smallest single replacement that turns `from` into `to`. */
export function diff(from: string, to: string): { start: number; end: number; insert: string } {
  let s = 0;
  while (s < from.length && s < to.length && from[s] === to[s]) s++;
  let e = 0;
  while (e < from.length - s && e < to.length - s && from[from.length - 1 - e] === to[to.length - 1 - e]) e++;
  return { start: s, end: from.length - e, insert: to.slice(s, to.length - e) };
}
