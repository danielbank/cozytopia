import { describe, expect, it } from "vitest";
import { allTables, cellStarts, displayWidth, splitRow, tableAt, tableEnter, tidyTable, tidyTables, tidyWidth } from "./tableText";

const HEBREW =
  "## Hebrew words\n| Hebrew | say it | English |\n|---|---|---|\n| sefer | SEH-fer | book\n| shalom | shah-LOHM | peace |\n\nafter";

describe("finding tables", () => {
  it("needs a rule as its second line", () => {
    expect(tableAt(HEBREW, 20)).toMatchObject({ firstLine: 1, lastLine: 4 });
    expect(tableAt("| not | a table |\nplain", 3)).toBeNull();
    expect(tableAt(HEBREW, 3)).toBeNull();
    expect(allTables(HEBREW)).toHaveLength(1);
  });
  it("splits cells on unescaped pipes outside code", () => {
    expect(splitRow("| a \\| b | `x|y` | c |")).toEqual(["a \\| b", "`x|y`", "c"]);
  });
});

describe("tidying", () => {
  const src = HEBREW.split("\n").slice(1, 5).join("\n");
  it("pads the columns so they line up", () => {
    expect(tidyTable(src, { pad: true })).toBe(
      [
        "| Hebrew | say it    | English |",
        "| ------ | --------- | ------- |",
        "| sefer  | SEH-fer   | book    |",
        "| shalom | shah-LOHM | peace   |",
      ].join("\n"),
    );
  });
  it("compacts to single spaces", () => {
    expect(tidyTable(src, { pad: false })).toBe(
      ["| Hebrew | say it | English |", "| --- | --- | --- |", "| sefer | SEH-fer | book |", "| shalom | shah-LOHM | peace |"].join("\n"),
    );
  });
  it("keeps alignment and fills ragged rows", () => {
    expect(tidyTable("| A | B |\n|:-|-:|\n| long |", { pad: true })).toBe("| A    |   B |\n| :--- | --: |\n| long |     |");
  });
  it("counts emoji and CJK as two columns", () => {
    expect(displayWidth("🏺")).toBe(2);
    expect(displayWidth("東京")).toBe(4);
    expect(tidyWidth("| 東京 | a |\n|---|---|")).toBe(14);
  });
  it("tidies only the tables, leaving the rest of the note", () => {
    expect(tidyTables(HEBREW, () => false)).toContain("| sefer | SEH-fer | book |\n");
    expect(tidyTables(HEBREW, () => false).startsWith("## Hebrew words\n")).toBe(true);
    expect(tidyTables(HEBREW, () => false).endsWith("\n\nafter")).toBe(true);
  });
});

describe("cells", () => {
  it("lists each cell's start, skipping the rule row", () => {
    const t = tableAt(HEBREW, 20)!;
    expect(cellStarts(HEBREW, t).map((i) => HEBREW.slice(i, i + 3))).toEqual([
      "Heb",
      "say",
      "Eng",
      "sef",
      "SEH",
      "boo",
      "sha",
      "sha",
      "pea",
    ]);
  });
});

describe("Enter in a table", () => {
  const TABLE = "| A | B |\n| --- | --- |\n| a | b |";
  it("adds an empty row below, caret in its first cell", () => {
    const r = tableEnter(TABLE, TABLE.indexOf("a |"))!;
    expect(r.text).toBe(TABLE + "\n|   |   |");
    expect(r.caret).toBe(TABLE.length + 3);
  });
  it("puts a row under the rule when pressed in the header", () => {
    expect(tableEnter(TABLE, 2)!.text).toBe("| A | B |\n| --- | --- |\n|   |   |\n| a | b |");
  });
  it("leaves the table from an empty row", () => {
    const text = TABLE + "\n|   |   |\nafter";
    const r = tableEnter(text, text.indexOf("|   |") + 2)!;
    expect(r.text).toBe(TABLE + "\n\n\nafter");
    expect(r.text.slice(r.caret)).toBe("\nafter");
    expect(tableEnter(TABLE + "\n|   |   |", TABLE.length + 3)).toEqual({ text: TABLE + "\n\n", caret: TABLE.length + 2 });
  });
  it("works on a table that is only a header and a rule", () => {
    expect(tableEnter("| A | B |\n| --- | --- |", 2)!.text).toBe("| A | B |\n| --- | --- |\n|   |   |");
  });
  it("leaves Enter on the rule row alone, for typing a table by hand", () => {
    expect(tableEnter("| A | B |\n|---|---|", 15)).toBeNull();
  });
  it("is not about tables elsewhere", () => expect(tableEnter("plain", 2)).toBeNull());
});
