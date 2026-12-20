/**
 * Current weather for every quick scene's city, from Open-Meteo (free, no key),
 * in one answer: `{ byId: { <scene id>: conditions | null } }`.
 *
 * Only the quick scenes' own places are looked up, so this isn't an open
 * proxy. One upstream call covers them all, and the answer is the same for
 * everyone, so it's cached for ten minutes here and at the edge: a busy day
 * makes about one call per region every ten minutes.
 */

import { QUICK_PLACES, conditionsFromOpenMeteo, type Conditions } from "@cozytopia/room/localWeather";

const FRESH_SECONDS = 600;

export async function GET(): Promise<Response> {
  const ids = Object.keys(QUICK_PLACES);
  const places = ids.map((id) => QUICK_PLACES[id]!);
  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${places.map((p) => p.lat).join(",")}&longitude=${places.map((p) => p.lon).join(",")}` +
    "&current=weather_code,precipitation,snowfall,wind_speed_10m,wind_direction_10m,is_day&timezone=auto";
  try {
    const res = await fetch(url, { next: { revalidate: FRESH_SECONDS }, signal: AbortSignal.timeout(4000) });
    if (!res.ok) return Response.json({ error: `Weather service: HTTP ${res.status}` }, { status: 502 });
    const json: unknown = await res.json();
    // Several places come back as an array, in the order asked; one comes back bare.
    const list = Array.isArray(json) ? json : [json];
    const byId: Record<string, Conditions | null> = {};
    ids.forEach((id, i) => (byId[id] = conditionsFromOpenMeteo(list[i])));
    if (!Object.values(byId).some(Boolean)) return Response.json({ error: "Weather service sent something unexpected" }, { status: 502 });
    return Response.json(
      { byId },
      { headers: { "Cache-Control": `public, s-maxage=${FRESH_SECONDS}, stale-while-revalidate=${FRESH_SECONDS}` } },
    );
  } catch {
    return Response.json({ error: "Weather service unreachable" }, { status: 502 });
  }
}
