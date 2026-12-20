"use client";

/**
 * The quick scenes' live weather on the client: fetched from our
 * /api/weather route when the lobby opens, kept ten minutes, and turned into
 * each scene's program right now when it's picked. If the weather can't be
 * had, the scene plays as designed.
 */

import { useSyncExternalStore } from "react";
import { create } from "zustand";
import { localHour } from "@cozytopia/room/clock";
import { QUICK_PLACES, fmtHour, localScene, weatherFrom, type LocalWeather } from "@cozytopia/room/localWeather";
import { placeName } from "./places";
import type { RecordedScene } from "@cozytopia/room/scenes";

const FRESH_MS = 10 * 60_000;
const WAIT_MS = 3000;

type Entry = { weather: LocalWeather | null; at: number };

interface QuickWeather {
  byId: Record<string, Entry>;
  /** The scene's city's weather now (fetched if missing or stale); null if it can't be had. */
  load(id: string): Promise<LocalWeather | null>;
}

/** The one lookup in flight: every place's weather comes back in one answer. */
let inflight: Promise<void> | null = null;

const useQuickWeather = create<QuickWeather>((set, get) => {
  const fetchAll = () =>
    (inflight ??= (async () => {
      const byId: Record<string, Entry> = {};
      try {
        const res = await fetch("/api/weather", { signal: AbortSignal.timeout(WAIT_MS) });
        if (res.ok) {
          const body = (await res.json()) as { byId?: Record<string, Parameters<typeof weatherFrom>[0] | null> };
          for (const [id, c] of Object.entries(body.byId ?? {})) byId[id] = { weather: c ? weatherFrom(c) : null, at: Date.now() };
        }
      } catch {
        // Offline or slow: the scenes play as designed.
      }
      // A place missing from the answer is unavailable until the next lookup.
      for (const id of Object.keys(QUICK_PLACES)) byId[id] ??= { weather: null, at: Date.now() };
      set({ byId });
      inflight = null;
    })());

  return {
    byId: {},
    async load(id) {
      if (!QUICK_PLACES[id]) return null;
      const have = get().byId[id];
      if (have && Date.now() - have.at < FRESH_MS) return have.weather;
      await fetchAll();
      return get().byId[id]?.weather ?? null;
    },
  };
});

/** Look up every quick scene's weather (the lobby shows them): one request for them all. */
export function prefetchQuickWeather(ids: readonly string[]): void {
  const first = ids.find((id) => QUICK_PLACES[id]);
  if (first) void useQuickWeather.getState().load(first);
}

/** The scene's city's hour now. */
const hourIn = (id: string) => localHour(QUICK_PLACES[id]?.timezone ?? "local") ?? 12;

/**
 * The sky in one emoji: what's falling, else the cloud, else day or night.
 * Fog shows as a cloud: the fog emoji draws as a grey smudge on many systems.
 */
function skyEmoji(w: LocalWeather, hour: number): string {
  if (/thunder/.test(w.label)) return "⛈️";
  if (w.snow > 0) return "❄️";
  if (w.rain > 0) return "🌧️";
  if (/fog/.test(w.label) || w.label === "overcast") return "☁️";
  const day = w.day ?? (hour >= 6 && hour < 18);
  if (w.label === "partly cloudy") return day ? "⛅" : "☁️";
  return day ? "☀️" : "🌙";
}

/** What a quick scene's button says. */
export interface SceneCard {
  /** The room's title once it plays: "Kyiv, right now". */
  title: string;
  /** Its name on the button: "Kyiv", "Maui" (the top bar's label too). */
  short: string;
  /** The place's own emoji: what tells it apart from the others. */
  emoji: string;
  /** Where its weather is: in, still being looked up, or not to be had (a scene with no place is "designed"). */
  status: "ready" | "loading" | "unavailable" | "designed";
  /** The sky there now, as one emoji, once the weather is in. */
  sky: string | null;
  /** The weather there now ("light rain"), once it's in. */
  weather: string | null;
  /** The time there now ("2:15 am"). */
  hour: string | null;
  /** The room's mood: "shutters open on the Nile, mint tea and a warm bossa". */
  mood: string;
  /** A short spoken name: "Cairo, clear, 1:01 am" (the mood is its description). */
  name: string;
}

/**
 * What a quick scene's button says: its own emoji and name, the weather and
 * hour there now, and the room's mood. While the weather is on its way the
 * line is just the local time, so nothing reads as stuck. Without `clock` (the
 * server's render, and the first one in the browser) the hour is left out: it's
 * to the minute, so the two could disagree and fail hydration.
 */
export function sceneCard(s: RecordedScene, weather: LocalWeather | null | undefined, clock = true): SceneCard {
  const place = QUICK_PLACES[s.id];
  if (!place)
    return {
      title: s.title,
      short: s.title,
      emoji: s.emoji,
      status: "designed",
      sky: null,
      weather: null,
      hour: null,
      mood: s.blurb,
      name: s.title,
    };
  const short = placeName(s);
  const h = clock ? hourIn(s.id) : null;
  const hour = h === null ? null : fmtHour(h);
  const at = hour ? `, ${hour}` : "";
  if (weather === undefined)
    return {
      title: `${place.city}, right now`,
      short,
      emoji: s.emoji,
      status: "loading",
      sky: null,
      weather: null,
      hour,
      mood: place.flavor,
      name: `${short}${at}`,
    };
  if (weather === null)
    return {
      title: s.title,
      short,
      emoji: s.emoji,
      status: "unavailable",
      sky: null,
      weather: null,
      hour,
      mood: place.flavor,
      name: `${short}${at}, weather unavailable`,
    };
  return {
    title: `${place.city}, right now`,
    short,
    emoji: s.emoji,
    status: "ready",
    sky: h === null ? null : skyEmoji(weather, h),
    weather: weather.label,
    hour,
    mood: place.flavor,
    name: `${short}, ${weather.label}${at}`,
  };
}

/** `sceneCard`, kept current as each scene's weather comes in. */
export function useSceneCard(): (s: RecordedScene) => ReturnType<typeof sceneCard> {
  const byId = useQuickWeather((q) => q.byId);
  // The clocks only once hydrated (see `sceneCard`).
  const clock = useSyncExternalStore(
    noSubscribe,
    () => true,
    () => false,
  );
  return (s) => sceneCard(s, byId[s.id]?.weather, clock);
}

/** The scene to play: in its city's weather right now, or as designed if that can't be had. */
export async function sceneNow(s: RecordedScene): Promise<{ program: string; title: string }> {
  const place = QUICK_PLACES[s.id];
  const weather = place ? await useQuickWeather.getState().load(s.id) : null;
  if (!place || !weather) return { program: s.program, title: s.title };
  return localScene(s, place, weather, hourIn(s.id));
}

const noSubscribe = () => () => {};
