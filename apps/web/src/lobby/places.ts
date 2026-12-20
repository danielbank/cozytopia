/**
 * The quick scenes as places: grouped by where in the world they are, for the
 * lobby (a sticky per region, or per page of a big region) and the top bar's
 * place picker, and found by typing. Within a region places go A to Z by the
 * name on their button, so a long region can be scanned.
 *
 * A region has one name, used everywhere it shows. When a region outgrows its
 * name (Oceania beyond Maui), give it its own entry in
 * PlaceRegion and REGIONS and move its places there.
 */

import { QUICK_PLACES, type PlaceRegion } from "@cozytopia/room/localWeather";
import { jaroWinkler } from "./similarity";

export type GroupId = PlaceRegion | "elsewhere";

/** The regions, in the order they're shown. A scene with no place goes last, under "More rooms". */
const REGIONS: readonly { id: GroupId; title: string }[] = [
  { id: "europe", title: "Europe & the Middle East" },
  { id: "africa", title: "Africa" },
  { id: "asia", title: "Asia" },
  { id: "americas", title: "The Americas & the Pacific" },
  { id: "elsewhere", title: "More rooms" },
];

export interface PlaceGroup<S> {
  id: GroupId;
  title: string;
  scenes: S[];
}

const regionOf = (id: string): GroupId => QUICK_PLACES[id]?.region ?? "elsewhere";

/** The name on a place's button: its short name, else its city before any comma, else the scene's title. */
export function placeName(s: { id: string; title: string }): string {
  const p = QUICK_PLACES[s.id];
  return p ? (p.short ?? p.city.split(",")[0]!) : s.title;
}

const byName = <S extends { id: string; title: string }>(a: S, b: S) => placeName(a).localeCompare(placeName(b));

/** The scenes by region, in REGIONS order, A to Z within each; empty regions are left out. */
export function placeGroups<S extends { id: string; title: string }>(scenes: readonly S[]): PlaceGroup<S>[] {
  return REGIONS.map((r) => ({ ...r, scenes: scenes.filter((s) => regionOf(s.id) === r.id).sort(byName) })).filter(
    (g) => g.scenes.length > 0,
  );
}

/** A lobby sticky's worth of places: a region, or one page of a region too big for one sticky. */
export interface PlacePage<S> extends PlaceGroup<S> {
  /** This page of the region (1-based), and how many pages the region has. */
  page: number;
  pages: number;
}

/** Most places on one lobby sticky: three rows of two, which fit a phone's sticky with each room's mood. */
const PLACES_PER_STICKY = 6;

/** The groups cut into stickies of at most `per` places, split evenly (7 makes 4 + 3, not 6 + 1). */
export function placePages<S>(groups: readonly PlaceGroup<S>[], per = PLACES_PER_STICKY): PlacePage<S>[] {
  return groups.flatMap((g) => {
    const pages = Math.ceil(g.scenes.length / per);
    const size = Math.ceil(g.scenes.length / pages);
    return Array.from({ length: pages }, (_, i) => ({ ...g, scenes: g.scenes.slice(i * size, (i + 1) * size), page: i + 1, pages }));
  });
}

/** Lowercase, without accents: "Çay" finds "cay", "koln" finds "Köln". */
const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
const words = (s: string | undefined) =>
  s
    ? fold(s)
        .split(/[^\p{L}\p{N}]+/u)
        .filter(Boolean)
    : [];

/**
 * How well a scene matches what was typed: 0 if it doesn't. Every typed word
 * must start a word of the place somewhere ("tea" finds teahouse, not
 * "instead"); a word in its name or other names counts most, then its
 * country, then the room's title, then its mood or region, and a whole word
 * counts half again ("tea" in "tea hills" beats "teak", but a mood never
 * outranks a title).
 *
 * A word that starts nothing may be a typo: if it's close to a word of the
 * place's names or country (Jaro-Winkler, see `NEAR`), it counts for a third,
 * so "mara" finds Marrakech, below any place the word really starts.
 */
/** How alike a typed word and a place's word must be to count as a typo of it. */
const NEAR = 0.85;
/** Shorter words are left exact: two or three letters are alike too easily. */
const NEAR_MIN_LENGTH = 4;

const isNear = (typed: string, ws: readonly string[]) => typed.length >= NEAR_MIN_LENGTH && ws.some((h) => jaroWinkler(typed, h) >= NEAR);

function placeScore(s: { id: string; title: string }, query: string): number {
  const typed = words(query);
  if (typed.length === 0) return 1;
  const p = QUICK_PLACES[s.id];
  const tiers: [number, string[]][] = [
    [8, [...words(placeName(s)), ...words(p?.city), ...(p?.aliases ?? []).flatMap(words)]],
    [4, words(p?.country)],
    [2, words(s.title)],
    [1, [...words(p?.flavor), ...words(REGIONS.find((r) => r.id === regionOf(s.id))?.title)]],
  ];
  let score = 0;
  for (const w of typed) {
    const best =
      Math.max(0, ...tiers.map(([n, ws]) => (ws.includes(w) ? n * 1.5 : ws.some((h) => h.startsWith(w)) ? n : 0))) ||
      Math.max(0, ...tiers.slice(0, 2).map(([n, ws]) => (isNear(w, ws) ? n / 3 : 0)));
    if (best === 0) return 0;
    score += best;
  }
  return score;
}

/** The scenes that match, best first (ties A to Z): what a search shows, and what Enter opens. */
export function searchPlaces<S extends { id: string; title: string }>(scenes: readonly S[], query: string): S[] {
  return scenes
    .map((s) => ({ s, score: placeScore(s, query) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || byName(a.s, b.s))
    .map((x) => x.s);
}

/** Somewhere else: a random scene that isn't the one playing (`rand` is in [0, 1)). */
export function anotherPlace<S extends { id: string }>(
  scenes: readonly S[],
  currentId: string | null,
  rand = Math.random(),
): S | undefined {
  const others = scenes.filter((s) => s.id !== currentId);
  return others[Math.min(others.length - 1, Math.floor(rand * others.length))];
}
