import { describe, expect, it } from "vitest";
import { hasMath } from "./math";

describe("hasMath", () => {
  it("finds a closed $$…$$", () => {
    expect(hasMath("Area: $$\\int_0^1 x\\,dx$$")).toBe(true);
    expect(hasMath("$$\n\\ce{2H2 + O2 -> 2H2O}\n$$")).toBe(true);
  });
  it("leaves prices and half-written formulas alone", () => {
    expect(hasMath("Coffee was $5, lunch $12")).toBe(false);
    expect(hasMath("Next: $$\\int_0^1 x")).toBe(false);
    expect(hasMath("$$$$")).toBe(false);
  });
});

describe("a lone $$…$$ draws as display math", () => {
  const render = async (md: string) => {
    const { unified } = await import("unified");
    const { default: remarkParse } = await import("remark-parse");
    const { default: remarkMath } = await import("remark-math");
    const { default: remarkRehype } = await import("remark-rehype");
    const { default: rehypeKatex } = await import("rehype-katex");
    const { remarkLoneMathDisplays } = await import("./math");
    const p = unified()
      .use(remarkParse)
      .use(remarkMath, { singleDollarTextMath: false })
      .use(remarkLoneMathDisplays)
      .use(remarkRehype)
      .use(rehypeKatex);
    return JSON.stringify(await p.run(p.parse(md)));
  };
  it("on its own line", async () => {
    expect(await render("$$\\int_0^1 x\\,dx$$")).toContain("katex-display");
  });
  it("but not mid-sentence", async () => {
    const html = await render("Inline $$E=mc^2$$ here.");
    expect(html).toContain("katex");
    expect(html).not.toContain("katex-display");
  });
  it("leaves a single $ alone", async () => {
    expect(await render("Coffee $5, lunch $12")).not.toContain("katex");
  });
});
