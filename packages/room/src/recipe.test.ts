import { describe, expect, it } from "vitest";
import { RAINY_TOKYO } from "./streams";
import {
  FOLD,
  decode,
  foldLine,
  foldString,
  groupStatements,
  judgeFromSearch,
  lex,
  markPatch,
  readProgram,
  readRecipeOpen,
  RECIPE_KEY,
  writeRecipeOpen,
} from "./recipe";

const shown = (src: string) =>
  foldLine(src)
    .map((t) => t.text)
    .join(" ");

describe("lex", () => {
  it("tells a statement's name, component, strings, numbers and references apart", () => {
    const t = lex('scene = Scene("kachidoki-corner-desk", 2, [lamp, rain])');
    expect(t.map((x) => x.kind)).toEqual([
      "name",
      "op",
      "comp",
      "punct",
      "str",
      "punct",
      "num",
      "punct",
      "punct",
      "ref",
      "punct",
      "ref",
      "punct",
      "punct",
    ]);
    expect(t.find((x) => x.kind === "num")?.text).toBe("2");
  });

  it("reads negative and decimal numbers, and actions", () => {
    const t = lex("x = Rain(0.3, -0.4)");
    expect(t.filter((x) => x.kind === "num").map((x) => x.text)).toEqual(["0.3", "-0.4"]);
    expect(lex('d = Suggest("dusk", @ToAssistant("Make it 8pm"))').some((x) => x.kind === "action" && x.text === "@ToAssistant")).toBe(
      true,
    );
  });

  it("lexes a half-written line as far as it goes", () => {
    const t = lex('plan = Sticky("## Tonight\\n- [ ] Rea');
    expect(t.at(-1)).toEqual({ kind: "str", text: '"## Tonight\\n- [ ] Rea' });
  });
});

describe("folding", () => {
  it("leaves short strings alone", () => {
    expect(foldString('"rain gets heavier"')).toEqual({ text: '"rain gets heavier"', folded: false });
  });

  it("folds long strings to FOLD characters with an ellipsis, quotes kept", () => {
    const long = `"${"a".repeat(FOLD + 10)}"`;
    const f = foldString(long);
    expect(f.folded).toBe(true);
    expect(f.text).toBe(`"${"a".repeat(FOLD)} …"`);
  });

  it("never cuts a fold inside an escape", () => {
    const lit = `"${"a".repeat(FOLD - 1)}\\nmore text after the break"`;
    expect(foldString(lit).text).toBe(`"${"a".repeat(FOLD - 1)} …"`);
  });

  it("keeps the whole literal on a folded token, for expanding", () => {
    const src = 'heavy = Suggest("rain gets heavier", @ToAssistant("Make the rain much, much heavier, like a real storm"))';
    const folded = foldLine(src).filter((t) => t.full);
    expect(folded).toHaveLength(1);
    expect(folded[0]!.full).toBe('"Make the rain much, much heavier, like a real storm"');
  });

  it("folds a Sticky to its first heading and gives its colour a swatch", () => {
    const line = RAINY_TOKYO.program.split("\n").find((l) => l.startsWith("plan ="))!;
    const tokens = foldLine(line);
    const strs = tokens.filter((t) => t.kind === "str");
    expect(strs[0]!.text).toBe('"## Tonight …"');
    expect(strs[0]!.full).toContain("photosynthesis");
    expect(strs[1]).toMatchObject({ text: '"mint"', swatch: "mint" });
    expect(shown(line)).toBe('plan = Sticky ( "## Tonight …" , "mint" )');
  });

  it("folds a Sticky without a heading to its first line, and gives no swatch for an unknown colour", () => {
    const tokens = foldLine('a = Sticky("Buy milk\\nand eggs", "teal")');
    expect(tokens.filter((t) => t.kind === "str").map((t) => [t.text, t.swatch])).toEqual([
      ['"Buy milk …"', undefined],
      ['"teal"', undefined],
    ]);
  });

  it("folds a Sticky still being written without closing its quote", () => {
    expect(foldLine('plan = Sticky("## Tonight\\n- [ ] Rea').find((t) => t.kind === "str")!.text).toBe('"## Tonight …');
  });

  it("decodes escapes", () => {
    expect(decode('"a\\nb \\"c\\""')).toBe('a\nb "c"');
  });
});

describe("readProgram and groupStatements", () => {
  it("reads one statement per line, the last unfinished while streaming", () => {
    const s = readProgram('root = Room("A", scene)\nscene = Scene("x", 2, [])\nlamp = La', true);
    expect(s.map((x) => [x.name, x.comp, x.complete])).toEqual([
      ["root", "Room", true],
      ["scene", "Scene", true],
      ["lamp", null, false],
    ]);
  });

  it("groups under Scene · Band · Board · Radio, keeping streaming order inside each", () => {
    const g = groupStatements(readProgram(RAINY_TOKYO.program, false));
    expect(g.root.map((s) => s.name)).toEqual(["root"]);
    expect(g.groups.map((x) => x.label)).toEqual(["Scene", "Band", "Board", "Radio"]);
    expect(g.groups[0]!.statements.map((s) => s.name)).toEqual(["scene", "lamp", "tea", "rain"]);
    expect(g.groups[1]!.statements.map((s) => s.name)).toEqual([
      "track",
      "feel",
      "soft",
      "keys",
      "bass",
      "vinyl",
      "drizzle",
      "drums",
      "lead",
    ]);
    expect(g.groups[2]!.statements.map((s) => s.name)).toEqual(["board", "plan", "words"]);
    expect(g.groups[3]!.statements.map((s) => s.name)).toEqual(["radio", "flute", "piano", "dawn"]);
    expect(g.pending).toEqual([]);
  });

  it("puts a painted room's Still under Scene", () => {
    const g = groupStatements(
      readProgram(
        'root = Room("A", scene)\nscene = Scene(still, 2, [])\nstill = Painted("a treehouse in the rain", "jiuzhaigou-tatami-parlor")',
        false,
      ),
    );
    expect(g.groups[0]!.statements.map((s) => s.name)).toEqual(["scene", "still"]);
    expect(g.pending).toEqual([]);
  });

  it("leaves out empty groups and holds a statement whose component isn't written yet", () => {
    const g = groupStatements(readProgram('root = Room("A", scene)\nscene = Scene("x", 2, [])\ntra', true));
    expect(g.groups.map((x) => x.label)).toEqual(["Scene"]);
    expect(g.pending.map((s) => s.src)).toEqual(["tra"]);
  });
});

describe("markPatch", () => {
  const base = ['scene = Scene("x", 2, [lamp, rain])', 'lamp = Lamp("desk", "warm", 0.8)', "rain = Rain(0.65, 0.25)"].join("\n");

  it("marks rewritten statements changed, new ones added, repeated ones same", () => {
    const patch = ['scene = Scene("x", 2, [lamp, rain, snow])', "snow = Snow(0.6)", 'lamp = Lamp("desk", "warm", 0.8)'].join("\n");
    expect(Object.fromEntries(markPatch(base, patch))).toEqual({ scene: "changed", snow: "added", lamp: "same" });
  });

  it("is empty for an empty Patch", () => {
    expect(markPatch(base, "").size).toBe(0);
  });
});

describe("the recipe drawer, remembered", () => {
  const memory = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
  };

  it("parses ?judge", () => {
    expect(judgeFromSearch("?judge=1")).toBe(true);
    expect(judgeFromSearch("?judge")).toBe(true);
    expect(judgeFromSearch("?judge=0")).toBe(false);
    expect(judgeFromSearch("?judge=off")).toBe(false);
    expect(judgeFromSearch("?scene=x")).toBeNull();
  });

  it("opens from the URL and remembers it; later visits read the browser's choice", () => {
    const s = memory();
    expect(readRecipeOpen(s, "")).toBe(false);
    expect(readRecipeOpen(s, "?judge=1")).toBe(true);
    expect(s.m.get(RECIPE_KEY)).toBe("open");
    expect(readRecipeOpen(s, "")).toBe(true);
    writeRecipeOpen(s, false);
    expect(readRecipeOpen(s, "")).toBe(false);
    expect(readRecipeOpen(s, "?judge=0")).toBe(false);
  });

  it("works when storage is missing or throws", () => {
    const broken = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    expect(readRecipeOpen(broken, "")).toBe(false);
    expect(readRecipeOpen(broken, "?judge=1")).toBe(true);
    expect(readRecipeOpen(null, "?judge=1")).toBe(true);
    expect(() => writeRecipeOpen(broken, true)).not.toThrow();
  });
});

describe("the recorded scenes", () => {
  it("write one whole statement per line (newlines inside strings escaped), so the recipe reads them line by line", async () => {
    const { RECORDED_SCENES } = await import("./scenes");
    for (const scene of RECORDED_SCENES) {
      for (const line of scene.program.split("\n")) expect(line, scene.id).toMatch(/^[A-Za-z_]\w* = [A-Z]\w*\(.*\)$/);
    }
  });
});
