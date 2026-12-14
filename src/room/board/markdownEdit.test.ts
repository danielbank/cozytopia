import { describe, expect, it } from "vitest";
import { backspace, cycleHeading, diff, enter, indent, link, tableStarter, toggleList, wrap, type Doc } from "./markdownEdit";

/** `‸` is the caret; `«…»` a selection. Spaces are spelled out where they matter. */
function doc(s: string): Doc {
  if (s.includes("«")) {
    const a = s.indexOf("«");
    const b = s.indexOf("»") - 1;
    return { text: s.replace("«", "").replace("»", ""), a, b };
  }
  const a = s.indexOf("‸");
  return { text: s.replace("‸", ""), a, b: a };
}
function show(d: Doc | null): string | null {
  if (!d) return null;
  if (d.a === d.b) return d.text.slice(0, d.a) + "‸" + d.text.slice(d.a);
  return d.text.slice(0, d.a) + "«" + d.text.slice(d.a, d.b) + "»" + d.text.slice(d.b);
}
const run = (f: (d: Doc) => Doc | null, s: string) => show(f(doc(s)));

describe("Enter continues a list", () => {
  it.each([
    ["- milk‸", "- milk\n- ‸"],
    ["* milk‸", "* milk\n* ‸"],
    ["- [x] done‸", "- [x] done\n- [ ] ‸"],
    ["- [ ] todo‸", "- [ ] todo\n- [ ] ‸"],
    ["3. eggs‸", "3. eggs\n4. ‸"],
    ["1) a‸", "1) a\n2) ‸"],
    ["> quoted‸", "> quoted\n> ‸"],
    ["  - nested‸", "  - nested\n  - ‸"],
  ])("%j", (before, after) => expect(run(enter, before)).toBe(after));

  it("splits mid-line, carrying the rest to the new item", () => {
    expect(run(enter, "- buy‸ milk")).toBe("- buy\n- ‸milk");
  });
  it("replaces a selection first", () => {
    expect(run(enter, "- buy «some» milk")).toBe("- buy \n- ‸milk");
  });
  it("leaves plain lines and a caret inside the marker to the browser", () => {
    expect(run(enter, "hello‸")).toBeNull();
    expect(run(enter, "-‸ milk")).toBeNull();
  });
});

describe("Enter on an empty item", () => {
  it("leaves a top-level list", () => {
    expect(run(enter, "- milk\n- ‸")).toBe("- milk\n‸");
    expect(run(enter, "> a\n> ‸")).toBe("> a\n‸");
  });
  it("outdents a nested item first", () => {
    expect(run(enter, "- a\n  - b\n  - ‸")).toBe("- a\n  - b\n- ‸");
    expect(run(enter, "1. a\n   1. b\n   2. ‸")).toBe("1. a\n   1. b\n2. ‸");
  });
});

describe("renumbering", () => {
  it("counts on the items below", () => {
    expect(run(enter, "1. a‸\n2. b\n3. c")).toBe("1. a\n2. ‸\n3. b\n4. c");
  });
  it("leaves a list that wasn't in sequence alone", () => {
    expect(run(enter, "1. a‸\n5. b\n9. c")).toBe("1. a\n2. ‸\n5. b\n9. c");
  });
  it("keeps a chosen start", () => {
    expect(run(enter, "5. a‸")).toBe("5. a\n6. ‸");
  });
});

describe("Backspace after a bare marker", () => {
  it("removes it in one press", () => expect(run(backspace, "- a\n- ‸")).toBe("- a\n‸"));
  it("outdents a nested one first", () => expect(run(backspace, "- a\n  - ‸")).toBe("- a\n- ‸"));
  it("is ordinary anywhere else", () => {
    expect(run(backspace, "- a‸")).toBeNull();
    expect(run(backspace, "- ‸a")).toBeNull();
    expect(run(backspace, "plain‸")).toBeNull();
  });
});

describe("Tab and Shift+Tab", () => {
  it("indent to the text column of the item above", () => {
    expect(run((d) => indent(d, false), "- a\n- b‸")).toBe("- a\n  - b‸");
    expect(run((d) => indent(d, false), "1. a\n2. b‸")).toBe("1. a\n   1. b‸");
  });
  it("can't indent the first item", () => expect(run((d) => indent(d, false), "- a‸")).toBe("- a‸"));
  it("outdents and picks up the parent list's count", () => {
    expect(run((d) => indent(d, true), "1. a\n   1. b‸")).toBe("1. a\n2. b‸");
  });
  it("leaves Tab to the browser outside a list", () => {
    expect(indent(doc("plain‸"), false)).toBeNull();
  });
  it("moves several selected lines", () => {
    expect(run((d) => indent(d, false), "- a\n«- b\n- c»")).toBe("- a\n«  - b\n  - c»");
  });
});

describe("the Formatting bar", () => {
  it("wraps a selection, and unwraps it again", () => {
    expect(run((d) => wrap(d, "**"), "hello «world»")).toBe("hello **«world»**");
    expect(run((d) => wrap(d, "**"), "hello **«world»**")).toBe("hello «world»");
    expect(run((d) => wrap(d, "**"), "hello «**world**»")).toBe("hello «world»");
  });
  it("puts the caret between two markers when nothing is selected", () => {
    expect(run((d) => wrap(d, "**"), "a ‸")).toBe("a **‸**");
    expect(run((d) => wrap(d, "~~"), "‸")).toBe("~~‸~~");
  });
  it("tells italic from bold", () => {
    expect(run((d) => wrap(d, "*"), "**«bold»**")).toBe("***«bold»***");
  });
  it("cycles headings H1 → H4 → plain", () => {
    let d = doc("Title‸");
    const seen: string[] = [];
    for (let i = 0; i < 5; i++) {
      d = cycleHeading(d);
      seen.push(d.text);
    }
    expect(seen).toEqual(["# Title", "## Title", "### Title", "#### Title", "Title"]);
  });
  it("toggles lists on the selected lines", () => {
    expect(run((d) => toggleList(d, "bullet"), "«a\nb»")).toBe("«- a\n- b»");
    expect(run((d) => toggleList(d, "bullet"), "«- a\n- b»")).toBe("«a\nb»");
    expect(run((d) => toggleList(d, "number"), "«- a\n- b»")).toBe("«1. a\n2. b»");
    expect(run((d) => toggleList(d, "check"), "milk‸")).toBe("- [ ] milk‸");
  });
  it("makes a link from the selection", () => {
    expect(run((d) => link(d, "Cozy", "https://x.dev"), "see «Cozy»")).toBe("see [Cozy](https://x.dev)‸");
  });
  it("inserts a starter table on a fresh line with the first heading selected", () => {
    expect(run(tableStarter, "Words‸")).toBe("Words\n\n| «Column» | Column |\n| ------ | ------ |\n|        |        |");
  });
});

describe("diff", () => {
  it("finds the smallest replacement", () => {
    expect(diff("- a\n- b", "- a\n  - b")).toEqual({ start: 4, end: 4, insert: "  " });
    expect(diff("abc", "abc")).toEqual({ start: 3, end: 3, insert: "" });
  });
});

describe("italic and bold together", () => {
  it("unwraps only the one asked for", () => {
    expect(run((d) => wrap(d, "*"), "***«both»***")).toBe("**«both»**");
    expect(run((d) => wrap(d, "**"), "***«both»***")).toBe("*«both»*");
  });
});
