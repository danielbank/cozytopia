import { describe, expect, it } from "vitest";
import { QUICK_PLACES } from "@cozytopia/room/localWeather";
import { RECORDED_SCENES } from "@cozytopia/room/scenes";
import { anotherPlace, placeGroups, placeName, placePages, searchPlaces } from "./places";

const scene = (id: string) => RECORDED_SCENES.find((s) => s.id === id)!;
const matchesPlace = (s: { id: string; title: string }, query: string) => searchPlaces([s], query).length > 0;

describe("placeGroups", () => {
  it("puts every quick scene in exactly one region", () => {
    const all = placeGroups(RECORDED_SCENES).flatMap((g) => g.scenes.map((s) => s.id));
    expect([...all].sort()).toEqual(RECORDED_SCENES.map((s) => s.id).sort());
  });

  it("orders each region A to Z by the name on the button", () => {
    for (const g of placeGroups(RECORDED_SCENES)) {
      const names = g.scenes.map(placeName);
      expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
    }
  });

  it("gives every quick scene a place, so none falls into More rooms", () => {
    for (const s of RECORDED_SCENES) expect(QUICK_PLACES[s.id]?.region).toBeDefined();
    expect(placeGroups(RECORDED_SCENES).map((g) => g.id)).not.toContain("elsewhere");
  });

  it("puts a scene with no place under More rooms, and leaves empty regions out", () => {
    const groups = placeGroups([
      { id: "kyiv-podil", title: "x" },
      { id: "somewhere-new", title: "y" },
    ]);
    expect(groups.map((g) => g.id)).toEqual(["europe", "elsewhere"]);
  });
});

describe("placePages", () => {
  const group = (n: number) => ({ id: "europe" as const, title: "Europe", scenes: Array.from({ length: n }, (_, i) => i) });

  it("keeps a region that fits on one sticky", () => {
    expect(placePages([group(6)]).map((p) => [p.scenes.length, p.page, p.pages])).toEqual([[6, 1, 1]]);
  });

  it("splits a big region evenly, never leaving one place alone", () => {
    expect(placePages([group(7)]).map((p) => p.scenes.length)).toEqual([4, 3]);
    expect(placePages([group(13)]).map((p) => [p.scenes.length, p.page, p.pages])).toEqual([
      [5, 1, 3],
      [5, 2, 3],
      [3, 3, 3],
    ]);
  });

  it("keeps every place, in order", () => {
    expect(placePages([group(30)]).flatMap((p) => p.scenes)).toEqual(group(30).scenes);
  });
});

describe("placeName", () => {
  it("uses a place's short name, else its city before a comma", () => {
    expect(placeName(scene("foggy-bay"))).toBe("Maui");
    expect(placeName(scene("chiangmai-lanna"))).toBe("Chiang Mai");
  });
});

describe("the place's own emoji", () => {
  // The live sky sits right beside it, so a weather emoji would contradict it.
  const WEATHER = /[☀🌤⛅🌥☁🌦🌧⛈🌩🌨❄🌫🌁🌅🌄🌙🌈🌪⚡💧☔🌂]/u;
  it("is never weather", () => {
    for (const s of RECORDED_SCENES) expect(s.emoji, s.id).not.toMatch(WEATHER);
  });

  it("is different for every place", () => {
    expect(new Set(RECORDED_SCENES.map((s) => s.emoji)).size).toBe(RECORDED_SCENES.length);
  });
});

describe("searchPlaces matching", () => {
  it("matches the city, country, other names, title, mood or region, ignoring case", () => {
    expect(matchesPlace(scene("cairo-nile"), "CAI")).toBe(true);
    expect(matchesPlace(scene("cairo-nile"), "egypt")).toBe(true);
    expect(matchesPlace(scene("cairo-nile"), "nile")).toBe(true);
    expect(matchesPlace(scene("cairo-nile"), "mint tea")).toBe(true);
    expect(matchesPlace(scene("cairo-nile"), "africa")).toBe(true);
    expect(matchesPlace(scene("rainy-tokyo-2am"), "japan")).toBe(true);
    expect(matchesPlace(scene("foggy-bay"), "hawaii")).toBe(true);
    expect(matchesPlace(scene("cairo-nile"), "tokyo")).toBe(false);
  });

  it("matches the start of a word only", () => {
    expect(matchesPlace(scene("snowy-teahouse"), "tea")).toBe(true);
    expect(matchesPlace(scene("cairo-nile"), "ile")).toBe(false);
  });

  it("ignores accents", () => {
    expect(matchesPlace(scene("istanbul-bosphorus"), "cay")).toBe(true);
    expect(matchesPlace(scene("cologne-rhine"), "koln")).toBe(true);
  });

  it("forgives a typo in a place's name or country", () => {
    expect(matchesPlace(scene("marrakech-medina"), "mara")).toBe(true);
    expect(matchesPlace(scene("rainy-tokyo-2am"), "tokio")).toBe(true);
    expect(matchesPlace(scene("copenhagen-nyhavn"), "copenhagan")).toBe(true);
    expect(matchesPlace(scene("cairo-nile"), "mara")).toBe(false);
  });

  it("leaves words under four letters exact", () => {
    expect(matchesPlace(scene("rainy-tokyo-2am"), "tko")).toBe(false);
  });

  it("matches everything when nothing is typed", () => {
    expect(matchesPlace(scene("cairo-nile"), "  ")).toBe(true);
  });
});

describe("searchPlaces", () => {
  it("puts places named for what was typed ahead of places whose mood mentions it", () => {
    const ids = searchPlaces(RECORDED_SCENES, "tea").map((s) => s.id);
    // Jiuzhaigou's room is a teahouse (its title); Cairo only has mint tea in its mood.
    expect(ids.indexOf("snowy-teahouse")).toBeLessThan(ids.indexOf("cairo-nile"));
  });

  it("ranks a whole word above the start of a longer one", () => {
    // "tea hills" (Munnar) before "teak" (Chiang Mai).
    const ids = searchPlaces(RECORDED_SCENES, "tea").map((s) => s.id);
    expect(ids.indexOf("munnar-tea-hills")).toBeLessThan(ids.indexOf("chiangmai-lanna"));
  });

  it("ranks a city's name above a country", () => {
    expect(searchPlaces(RECORDED_SCENES, "new york")[0]?.id).toBe("nyc-central-park");
    expect(searchPlaces(RECORDED_SCENES, "par")[0]?.id).toBe("paris-opera");
  });

  it("puts a typo's place below places the word really starts", () => {
    expect(searchPlaces(RECORDED_SCENES, "mara")[0]?.id).toBe("marrakech-medina");
    const ids = searchPlaces(RECORDED_SCENES, "vien").map((s) => s.id);
    expect(ids[0]).toBe("vienna-stephansdom");
  });

  it("breaks ties A to Z, and leaves out what doesn't match", () => {
    const names = searchPlaces(RECORDED_SCENES, "usa").map(placeName);
    expect(names).toEqual(["Maui", "New York", "San Francisco"]);
  });
});

describe("anotherPlace", () => {
  it("never picks the place that's playing", () => {
    for (const r of [0, 0.25, 0.5, 0.999]) expect(anotherPlace(RECORDED_SCENES, "kyiv-podil", r)?.id).not.toBe("kyiv-podil");
  });

  it("can pick any place when nothing is playing", () => {
    expect(anotherPlace(RECORDED_SCENES, null, 0)?.id).toBe(RECORDED_SCENES[0]!.id);
  });
});
