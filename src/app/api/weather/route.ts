/**
 * Current weather for a quick scene's city, from Open-Meteo (free, no key).
 *
 * Only the quick scenes' own places can be looked up (`?scene=<id>`), so this
 * isn't an open proxy. Answers are cached for ten minutes, here and at the
 * edge, so a busy day makes few calls upstream.
 */

import { QUICK_PLACES, conditionsFromOpenMeteo } from "@/room/localWeather";

const FRESH_SECONDS = 600;

export async function GET(req: Request): Promise<Response> {
  const id = new URL(req.url).searchParams.get("scene") ?? "";
  const place = Object.hasOwn(QUICK_PLACES, id) ? QUICK_PLACES[id] : undefined;
  if (!place) return Response.json({ error: "Unknown scene" }, { status: 404 });

  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${place.lat}&longitude=${place.lon}` +
    "&current=weather_code,precipitation,snowfall,wind_speed_10m,wind_direction_10m,is_day&timezone=auto";
  try {
    const res = await fetch(url, { next: { revalidate: FRESH_SECONDS }, signal: AbortSignal.timeout(4000) });
    if (!res.ok) return Response.json({ error: `Weather service: HTTP ${res.status}` }, { status: 502 });
    const conditions = conditionsFromOpenMeteo(await res.json());
    if (!conditions) return Response.json({ error: "Weather service sent something unexpected" }, { status: 502 });
    return Response.json({ conditions }, { headers: { "Cache-Control": `public, s-maxage=${FRESH_SECONDS}, stale-while-revalidate=${FRESH_SECONDS}` } });
  } catch {
    return Response.json({ error: "Weather service unreachable" }, { status: 502 });
  }
}
