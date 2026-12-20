/**
 * Markdown tables in a sticky: find them, tidy them (padded so the columns
 * line up in the monospace editor, or compact), and walk their cells.
 */

export type TableSpan = { start: number; end: number; firstLine: number; lastLine: number };

const isRow = (l: string) => /^\s*\|/.test(l);
const isRule = (l: string) => /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/.test(l);

/** Split a row into cells on unescaped pipes outside inline code. */
export function splitRow(line: string): string[] {
  const cells: string[] = [];
  let cur = "";
  let code = false;
  const s = line
    .trim()
    .replace(/^\|/, "")
    .replace(/(?<!\\)\|$/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "`") code = !code;
    if (c === "\\" && s[i + 1] === "|") {
      cur += "\\|";
      i++;
      continue;
    }
    if (c === "|" && !code) {
      cells.push(cur.trim());
      cur = "";
      continue;
    }
    cur += c;
  }
  cells.push(cur.trim());
  return cells;
}

/** Columns a string takes in a monospace font: emoji and East Asian wide characters count as two. */
export function displayWidth(s: string): number {
  let w = 0;
  for (const ch of s) {
    const cp = ch.codePointAt(0)!;
    if (cp === 0xfe0f || cp === 0x200d || (cp >= 0x1f3fb && cp <= 0x1f3ff)) continue; // joiners, variation selectors, skin tones
    if (
      /\p{Extended_Pictographic}/u.test(ch) ||
      (cp >= 0x1100 &&
        (cp <= 0x115f ||
          (cp >= 0x2e80 && cp <= 0xa4cf) ||
          (cp >= 0xac00 && cp <= 0xd7a3) ||
          (cp >= 0xf900 && cp <= 0xfaff) ||
          (cp >= 0xfe30 && cp <= 0xfe4f) ||
          (cp >= 0xff00 && cp <= 0xff60) ||
          (cp >= 0xffe0 && cp <= 0xffe6)))
    )
      w += 2;
    else w += 1;
  }
  return w;
}

/** The table (header, rule, rows) whose lines include `pos`, or null. */
export function tableAt(text: string, pos: number): TableSpan | null {
  const lines = text.split("\n");
  let off = 0;
  let at = -1;
  const starts: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    starts.push(off);
    if (pos >= off && pos <= off + lines[i].length) at = i;
    off += lines[i].length + 1;
  }
  if (at < 0 || !isRow(lines[at])) return null;
  let a = at;
  let b = at;
  while (a > 0 && isRow(lines[a - 1])) a--;
  while (b < lines.length - 1 && isRow(lines[b + 1])) b++;
  // It's a table only if its second line is the rule.
  if (b - a < 1 || !isRule(lines[a + 1])) return null;
  return { start: starts[a], end: starts[b] + lines[b].length, firstLine: a, lastLine: b };
}

export function allTables(text: string): TableSpan[] {
  const out: TableSpan[] = [];
  let pos = 0;
  while (pos <= text.length) {
    const t = tableAt(text, pos);
    if (t) {
      out.push(t);
      pos = t.end + 1;
    } else {
      const nl = text.indexOf("\n", pos);
      if (nl < 0) break;
      pos = nl + 1;
    }
  }
  return out;
}

type Align = "l" | "c" | "r" | "";
const alignOf = (c: string): Align => (c.startsWith(":") && c.endsWith(":") ? "c" : c.endsWith(":") ? "r" : c.startsWith(":") ? "l" : "");

/**
 * Tidy one table's source. `pad`: line the columns up with spaces; otherwise
 * single spaces only. Ragged rows are filled with empty cells to the widest row.
 */
export function tidyTable(src: string, { pad }: { pad: boolean }): string {
  const lines = src.split("\n");
  const rows = lines.map(splitRow);
  const aligns = rows[1].map(alignOf);
  const n = Math.max(...rows.map((r) => r.length));
  const body = rows.filter((_, i) => i !== 1).map((r) => [...r, ...Array(n - r.length).fill("")]);
  const width = Array.from({ length: n }, (_, c) => Math.max(3, ...body.map((r) => displayWidth(r[c]))));
  const cell = (s: string, c: number) => {
    if (!pad) return s;
    const gap = width[c] - displayWidth(s);
    const al = aligns[c] ?? "";
    if (al === "r") return " ".repeat(gap) + s;
    if (al === "c") return " ".repeat(Math.floor(gap / 2)) + s + " ".repeat(Math.ceil(gap / 2));
    return s + " ".repeat(gap);
  };
  const line = (r: string[]) => `| ${r.map(cell).join(" | ")} |`;
  const rule = `| ${Array.from({ length: n }, (_, c) => {
    const w = pad ? width[c] : 3;
    const al = aligns[c] ?? "";
    return al === "c"
      ? ":" + "-".repeat(w - 2) + ":"
      : al === "r"
        ? "-".repeat(w - 1) + ":"
        : al === "l"
          ? ":" + "-".repeat(w - 1)
          : "-".repeat(w);
  }).join(" | ")} |`;
  const [head, ...rest] = body;
  return [line(head), rule, ...rest.map(line)].join("\n");
}

/** The widest line a tidy would produce, in columns. */
export const tidyWidth = (src: string) => Math.max(...tidyTable(src, { pad: true }).split("\n").map(displayWidth));

/** Cell starts (text offsets just after "| ") within a table's span. */
export function cellStarts(text: string, t: TableSpan): number[] {
  const out: number[] = [];
  let code = false;
  const ruleStart = text.indexOf("\n", t.start) + 1;
  const ruleEnd = text.indexOf("\n", ruleStart);
  for (let i = t.start; i < t.end; i++) {
    if (i >= ruleStart && i <= ruleEnd) continue; // never land in the |---| row
    const c = text[i];
    if (c === "`") code = !code;
    if (c === "\n") code = false;
    if (c === "|" && text[i - 1] !== "\\" && !code) {
      const lineEnd = text.indexOf("\n", i);
      const rest = text.slice(i + 1, lineEnd < 0 || lineEnd > t.end ? t.end : lineEnd);
      if (rest.trim() === "") continue; // the closing pipe
      out.push(i + 1 + (text[i + 1] === " " ? 1 : 0));
    }
  }
  return out;
}

/** An empty row for a table with `n` columns. */
export const emptyRow = (n: number) => `| ${Array(n).fill(" ").join(" | ")} |`;

/** Tidy every table in `text`. `pad(src)` says whether a given table gets padded. */
export function tidyTables(text: string, pad: (src: string) => boolean): string {
  let out = text;
  for (const t of allTables(text).reverse()) {
    const src = out.slice(t.start, t.end);
    out = out.slice(0, t.start) + tidyTable(src, { pad: pad(src) }) + out.slice(t.end);
  }
  return out;
}

/**
 * Enter in a table: add an empty row below the caret's row, caret in its first
 * cell; on an empty row, remove it and leave the table. Null when not in a table.
 */
export function tableEnter(text: string, caret: number): { text: string; caret: number } | null {
  const t = tableAt(text, caret);
  if (!t) return null;
  const lineStart = text.lastIndexOf("\n", caret - 1) + 1;
  const nl = text.indexOf("\n", caret);
  const lineEnd = nl < 0 ? text.length : nl;
  // Where the |---| row ends: rows below it are the body.
  const ruleStart = text.indexOf("\n", t.start) + 1;
  const ruleNl = text.indexOf("\n", ruleStart);
  const ruleEnd = ruleNl < 0 || ruleNl > t.end ? t.end : ruleNl;
  const inBody = lineStart > ruleEnd;
  if (inBody && splitRow(text.slice(lineStart, lineEnd)).every((c) => !c)) {
    // An empty row: drop it and step out below the table.
    // A blank line first: a plain line right under a table would still count as one of its rows.
    const before = text.slice(0, lineStart).replace(/\n$/, "");
    const after = text.slice(lineEnd).replace(/^\n/, "");
    return { text: before + "\n\n" + (after ? "\n" + after : ""), caret: before.length + 2 };
  }
  // On the |---| row the table is being typed by hand: an ordinary newline.
  if (lineStart >= ruleStart && lineStart <= ruleEnd) return null;
  // In the header, the new row goes just under the rule.
  const at = inBody ? lineEnd : ruleEnd;
  const row = "\n" + emptyRow(splitRow(text.slice(t.start, ruleStart - 1)).length);
  return { text: text.slice(0, at) + row + text.slice(at), caret: at + 3 };
}
