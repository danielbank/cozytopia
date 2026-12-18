import { describe, expect, it } from "vitest";
import { RECORDED_SCENES } from "@/room/scenes";
import { MAX_WORDS_CHARS, hasOutsideLink, isShortSlug, slugWords, tailFrom } from "./shortLink";

describe("short link words", () => {
  it("come from the greeting's first line, without markdown, accents or punctuation", () => {
    expect(slugWords("## Happy New Year, John!\nSee you in January.")).toBe("happy-new-year-john");
    expect(slugWords("\n---\n**Joyeux Noël**, Zoë 🎄")).toBe("joyeux-noel-zoe");
    expect(slugWords("🎄✨")).toBe("");
  });

  it("are cut at a whole word", () => {
    const w = slugWords("Merry Christmas and a very happy new year to the whole Henderson family");
    expect(w.length).toBeLessThanOrEqual(MAX_WORDS_CHARS);
    expect(w).toBe("merry-christmas-and-a-very-happy-new");
  });

  it("take a tail a card can read back, and only words-then-tail is a slug", () => {
    const tail = tailFrom(new Uint8Array([0, 30, 31, 200]));
    expect(tail).toMatch(/^[a-hj-km-np-z2-9]{4}$/);
    expect(isShortSlug(`happy-new-year-john-${tail}`)).toBe(true);
    expect(isShortSlug("happy-new-year-john")).toBe(false); // "john" can't be a tail: it has an o
    expect(isShortSlug("happy-new-year-j0hn")).toBe(false);
    expect(isShortSlug("../secrets-k7f2")).toBe(false);
    expect(isShortSlug(`${"a-".repeat(30)}k7f2`)).toBe(false);
  });
});

describe("outside links", () => {
  it("are found as addresses, markdown links and bare domains", () => {
    expect(hasOutsideLink("Verify your account at https://example.test/login")).toBe(true);
    expect(hasOutsideLink("go to www.bank-help.net")).toBe(true);
    expect(hasOutsideLink("[your gift](javascript:alert(1))")).toBe(true);
    expect(hasOutsideLink("claim it at giftcards.ru today")).toBe(true);
    expect(hasOutsideLink("ask paypal-help.ai for your refund")).toBe(true);
  });

  it("aren't hidden behind a host that starts with Cozytopia's", () => {
    expect(hasOutsideLink("Verify at https://cozytopia.app.evil-login.com/verify")).toBe(true);
    expect(hasOutsideLink("https://cozytopia.app@evil.com")).toBe(true);
    expect(hasOutsideLink("go to cozytopia.app.evil-login.com")).toBe(true);
    expect(hasOutsideLink("go to cozytopia.app-help.com")).toBe(true);
  });

  it("leave ordinary text and Cozytopia's own address alone", () => {
    expect(hasOutsideLink("## Happy New Year, John!\n100 bottles of champagne. Mr. Gatsby, etc.")).toBe(false);
    expect(hasOutsideLink("Make your own at cozytopia.app or https://cozytopia.app/g/abc-k7f2")).toBe(false);
    expect(hasOutsideLink("Make yours at cozytopia.app. Love, Ann")).toBe(false);
    expect(hasOutsideLink("Happy New Year.To all of you")).toBe(false);
    expect(hasOutsideLink("write me at john@gmail.com")).toBe(false);
  });

  it("aren't found in any bundled room's program", () => {
    for (const s of RECORDED_SCENES) expect(hasOutsideLink(s.program), s.id).toBe(false);
  });
});
