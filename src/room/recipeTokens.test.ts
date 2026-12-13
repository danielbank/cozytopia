import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { foldLine } from "./recipe";
import { Tokens } from "./RecipeDrawer";

const LONG = 'dusk = Suggest("stay past midnight", @ToAssistant("Make it 1am, with the lamp low"))';
const html = (oneLine: boolean) => renderToStaticMarkup(createElement(Tokens, { tokens: foldLine(LONG), family: null, oneLine }));

describe("Tokens", () => {
  it("lets a drawer row wrap after an opening bracket", () => {
    expect(html(false)).toContain("<wbr/>");
  });

  it("gives the tape no place to break: Chrome breaks at <wbr> even under nowrap, pushing the line off the strip", () => {
    expect(html(true)).not.toContain("<wbr");
  });
});
