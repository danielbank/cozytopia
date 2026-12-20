/**
 * Local weather for the quick scenes: a city's current conditions (from
 * Open-Meteo, through our /api/weather route) turned into the room's
 * weather, and the scene's recorded program rewritten to match.
 *
 * Pure: no fetching here.
 */

import { splitArgs } from "./painted";

/** The current conditions we use, trimmed from Open-Meteo's `current` block. */
export interface Conditions {
  /** WMO weather code. */
  code: number;
  /** mm in the last interval. */
  precipitation: number;
  /** cm in the last interval. */
  snowfall: number;
  /** km/h. */
  windSpeed: number;
  /** Degrees the wind blows from (meteorological). */
  windDirection: number;
  isDay: boolean;
}

export interface LocalWeather {
  /** Rain at the window, 0–1 (0 = none). */
  rain: number;
  /** Snow at the window, 0–1. */
  snow: number;
  /**
   * Cloud over the sky, 0–1, for a dry sky. Rain and snow bring their own
   * cloud in the room, so a code that falls leaves this at 0.
   */
  cloud: number;
  /** Slant, −1 (blowing left) … 1 (blowing right). */
  wind: number;
  /** A short description: "light rain", "clear"… */
  label: string;
  /** Whether the sun is up there (from the conditions; unknown → guessed from the hour). */
  day?: boolean;
}

/** WMO code → what falls, how hard, and what to call it. */
const CODES: Record<number, { rain?: number; snow?: number; cloud?: number; label: string }> = {
  0: { label: "clear" },
  1: { cloud: 0.2, label: "mostly clear" },
  2: { cloud: 0.5, label: "partly cloudy" },
  3: { cloud: 0.9, label: "overcast" },
  45: { cloud: 0.85, label: "fog" },
  48: { cloud: 0.85, label: "freezing fog" },
  51: { rain: 0.25, label: "drizzle" },
  53: { rain: 0.3, label: "drizzle" },
  55: { rain: 0.38, label: "heavy drizzle" },
  56: { rain: 0.3, label: "freezing drizzle" },
  57: { rain: 0.4, label: "freezing drizzle" },
  61: { rain: 0.45, label: "light rain" },
  63: { rain: 0.62, label: "rain" },
  65: { rain: 0.85, label: "heavy rain" },
  66: { rain: 0.5, label: "freezing rain" },
  67: { rain: 0.8, label: "freezing rain" },
  71: { snow: 0.3, label: "light snow" },
  73: { snow: 0.55, label: "snow" },
  75: { snow: 0.8, label: "heavy snow" },
  77: { snow: 0.25, label: "snow grains" },
  80: { rain: 0.5, label: "rain showers" },
  81: { rain: 0.7, label: "rain showers" },
  82: { rain: 0.95, label: "violent showers" },
  85: { snow: 0.5, label: "snow showers" },
  86: { snow: 0.8, label: "heavy snow showers" },
  95: { rain: 0.9, label: "thunderstorm" },
  96: { rain: 0.95, label: "thunderstorm with hail" },
  99: { rain: 1, label: "thunderstorm with hail" },
};

/** Wind this strong (km/h) slants the rain all the way. */
const FULL_SLANT_KMH = 40;

const round2 = (n: number) => Math.round(n * 100) / 100;

/** A city's conditions as the room's weather. */
export function weatherFrom(c: Conditions): LocalWeather {
  const known = CODES[c.code];
  // A code we don't know still rains if rain is falling: a little per mm.
  const fallback: { rain?: number; snow?: number; cloud?: number; label: string } =
    c.snowfall > 0
      ? { snow: Math.min(0.8, 0.3 + c.snowfall * 0.2), label: "snow" }
      : c.precipitation > 0
        ? { rain: Math.min(0.9, 0.3 + c.precipitation * 0.15), label: "rain" }
        : { label: "clear" };
  const kind = known ?? fallback;
  // Meteorological direction is where the wind comes from; it blows the other way. East is right.
  const toward = ((c.windDirection + 180) % 360) * (Math.PI / 180);
  const strength = Math.min(1, Math.max(0, c.windSpeed) / FULL_SLANT_KMH);
  const wind = round2(Math.sin(toward) * strength) || 0;
  return { rain: kind.rain ?? 0, snow: kind.snow ?? 0, cloud: kind.cloud ?? 0, wind, label: kind.label, day: c.isDay };
}

/** Open-Meteo's response, trimmed to the conditions we use; null if it isn't one. */
export function conditionsFromOpenMeteo(json: unknown): Conditions | null {
  const cur = (json as { current?: Record<string, unknown> } | null)?.current;
  if (!cur || typeof cur.weather_code !== "number") return null;
  const num = (k: string) => (typeof cur[k] === "number" && Number.isFinite(cur[k]) ? (cur[k] as number) : 0);
  return {
    code: cur.weather_code,
    precipitation: num("precipitation"),
    snowfall: num("snowfall"),
    windSpeed: num("wind_speed_10m"),
    windDirection: num("wind_direction_10m"),
    isDay: cur.is_day === 1,
  };
}

// --- The quick scenes' places -------------------------------------------------

export interface QuickPlace {
  city: string;
  lat: number;
  lon: number;
  timezone: string;
  /** The scene's mood, for the request written on the slip. */
  flavor: string;
  /** Where in the world, for grouping the places in the lobby and the place picker. */
  region: PlaceRegion;
  /** Its name on a button, when `city` is too long or too local ("Maui", not "Hana Bay, Maui"). */
  short?: string;
  /** The country, and other names people might type, for finding the place. */
  country: string;
  aliases?: string[];
}

/** The parts of the world the quick scenes are grouped by. */
export type PlaceRegion = "europe" | "africa" | "asia" | "americas";

/** Where each quick scene is: the coordinates our weather route may look up, and nothing else. */
export const QUICK_PLACES: Record<string, QuickPlace> = {
  "rainy-tokyo-2am": {
    city: "Tokyo",
    lat: 35.658,
    lon: 139.776,
    timezone: "Asia/Tokyo",
    flavor: "slow jazz, a warm desk lamp, nowhere to be",
    region: "asia",
    country: "Japan",
  },
  "snowy-teahouse": {
    city: "Jiuzhaigou",
    lat: 33.26,
    lon: 103.918,
    timezone: "Asia/Shanghai",
    flavor: "a tiny teahouse up the mountain, steam from the cup",
    region: "asia",
    country: "China",
    aliases: ["Sichuan"],
  },
  "foggy-bay": {
    city: "Hana Bay, Maui",
    lat: 20.758,
    lon: -155.99,
    timezone: "Pacific/Honolulu",
    flavor: "a veranda over the bay, bossa nova on the radio",
    region: "americas",
    short: "Maui",
    country: "United States",
    aliases: ["Hawaii", "USA"],
  },
  "paris-opera": {
    city: "Paris",
    lat: 48.872,
    lon: 2.332,
    timezone: "Europe/Paris",
    flavor: "across from the opera, tea, a good book, a slow ballad",
    region: "europe",
    country: "France",
  },
  "sf-fog": {
    city: "San Francisco",
    lat: 37.8,
    lon: -122.44,
    timezone: "America/Los_Angeles",
    flavor: "a parlor looking out at the Golden Gate, easy swing",
    region: "americas",
    country: "United States",
    aliases: ["California", "USA"],
  },
  "istanbul-bosphorus": {
    city: "Istanbul",
    lat: 41.031,
    lon: 28.983,
    timezone: "Europe/Istanbul",
    flavor: "a window bench over the Bosphorus, çay and a slow minor groove",
    region: "europe",
    country: "Türkiye",
    aliases: ["Turkey"],
  },
  "munnar-tea-hills": {
    city: "Munnar",
    lat: 10.089,
    lon: 77.06,
    timezone: "Asia/Kolkata",
    flavor: "a teakwood desk over the tea hills, chai and gentle keys",
    region: "asia",
    country: "India",
    aliases: ["Kerala"],
  },
  "cologne-rhine": {
    city: "Cologne",
    lat: 50.938,
    lon: 6.973,
    timezone: "Europe/Berlin",
    flavor: "balcony doors open on the Rhine, coffee and a slow ballad",
    region: "europe",
    country: "Germany",
    aliases: ["Köln"],
  },
  "kyiv-podil": {
    city: "Kyiv",
    lat: 50.459,
    lon: 30.518,
    timezone: "Europe/Kyiv",
    flavor: "a library alcove over Podil, tea and a slow minor swing",
    region: "europe",
    country: "Ukraine",
    aliases: ["Kiev"],
  },
  "cairo-nile": {
    city: "Cairo",
    lat: 30.038,
    lon: 31.231,
    timezone: "Africa/Cairo",
    flavor: "shutters open on the Nile, mint tea and a warm bossa",
    region: "africa",
    country: "Egypt",
  },
  "seville-santa-cruz": {
    city: "Seville",
    lat: 37.386,
    lon: -5.99,
    timezone: "Europe/Madrid",
    flavor: "a window bench over Santa Cruz, coffee and an easy bossa",
    region: "europe",
    country: "Spain",
    aliases: ["Sevilla", "Andalusia"],
  },
  "chiangmai-lanna": {
    city: "Chiang Mai",
    lat: 18.788,
    lon: 98.985,
    timezone: "Asia/Bangkok",
    flavor: "a teak veranda over the temple roofs, a slow warm ballad",
    region: "asia",
    country: "Thailand",
  },
  "bangalore-jacaranda": {
    city: "Bangalore",
    lat: 12.972,
    lon: 77.594,
    timezone: "Asia/Kolkata",
    flavor: "a teak desk under the jacaranda, filter coffee and an easy swing",
    region: "asia",
    country: "India",
    aliases: ["Bengaluru", "Karnataka"],
  },
  "marrakech-medina": {
    city: "Marrakech",
    lat: 31.629,
    lon: -7.989,
    timezone: "Africa/Casablanca",
    flavor: "arches over the medina, mint tea and a warm minor bossa",
    region: "africa",
    country: "Morocco",
    aliases: ["Marrakesh"],
  },
  "penang-george-town": {
    city: "George Town, Penang",
    lat: 5.414,
    lon: 100.329,
    timezone: "Asia/Kuala_Lumpur",
    flavor: "a day-bench by the shophouses, kopi and a breezy bossa",
    region: "asia",
    short: "Penang",
    country: "Malaysia",
    aliases: ["George Town"],
  },
  "shanghai-french-concession": {
    city: "Shanghai",
    lat: 31.211,
    lon: 121.448,
    timezone: "Asia/Shanghai",
    flavor: "a corner desk over the plane trees, green tea and a slow ballad",
    region: "asia",
    country: "China",
  },
  "amalfi-lemons": {
    city: "Amalfi",
    lat: 40.634,
    lon: 14.603,
    timezone: "Europe/Rome",
    flavor: "shutters open on the cliffs and the sea, espresso and an easy swing",
    region: "europe",
    country: "Italy",
    aliases: ["Amalfi Coast"],
  },
  "cdmx-condesa": {
    city: "Mexico City",
    lat: 19.412,
    lon: -99.173,
    timezone: "America/Mexico_City",
    flavor: "balcony doors over the jacarandas, café de olla and a lazy groove",
    region: "americas",
    short: "Mexico City",
    country: "Mexico",
    aliases: ["CDMX", "Condesa", "Ciudad de México"],
  },
  "copenhagen-nyhavn": {
    city: "Copenhagen",
    lat: 55.68,
    lon: 12.59,
    timezone: "Europe/Copenhagen",
    flavor: "a window bench over Nyhavn, coffee and a soft ballad",
    region: "europe",
    country: "Denmark",
    aliases: ["København", "Nyhavn"],
  },
  "rio-santa-teresa": {
    city: "Rio de Janeiro",
    lat: -22.921,
    lon: -43.188,
    timezone: "America/Sao_Paulo",
    flavor: "a veranda over the bay to Sugarloaf, coffee and a gentle bossa",
    region: "americas",
    short: "Rio",
    country: "Brazil",
    aliases: ["Santa Teresa"],
  },
  "venice-canal-study": {
    city: "Venice",
    lat: 45.438,
    lon: 12.335,
    timezone: "Europe/Rome",
    flavor: "a study over a green canal, espresso and a tender ballad",
    region: "europe",
    country: "Italy",
    aliases: ["Venezia"],
  },
  "vienna-stephansdom": {
    city: "Vienna",
    lat: 48.208,
    lon: 16.373,
    timezone: "Europe/Vienna",
    flavor: "tall windows toward St Stephen's, a Melange and a medium swing",
    region: "europe",
    country: "Austria",
    aliases: ["Wien"],
  },
  "prague-mala-strana": {
    city: "Prague",
    lat: 50.087,
    lon: 14.404,
    timezone: "Europe/Prague",
    flavor: "an attic bench over the roofs to Charles Bridge, coffee and an easy swing",
    region: "europe",
    country: "Czechia",
    aliases: ["Praha", "Czech Republic", "Malá Strana"],
  },
  "jerusalem-yemin-moshe": {
    city: "Jerusalem",
    lat: 31.773,
    lon: 35.224,
    timezone: "Asia/Jerusalem",
    flavor: "a stone alcove facing the Old City walls, mint tea and a gentle minor swing",
    region: "europe",
    country: "Israel",
    aliases: ["Yerushalayim", "Yemin Moshe"],
  },
  "addis-entoto": {
    city: "Addis Ababa",
    lat: 9.055,
    lon: 38.75,
    timezone: "Africa/Addis_Ababa",
    flavor: "a veranda under the Entoto ridge, buna from the jebena and a slow minor groove",
    region: "africa",
    short: "Addis",
    country: "Ethiopia",
    aliases: ["Addis", "Entoto"],
  },
  "delhi-lodhi-garden": {
    city: "New Delhi",
    lat: 28.593,
    lon: 77.219,
    timezone: "Asia/Kolkata",
    flavor: "a bungalow veranda by Lodhi Garden, chai and samosas and an easy swing",
    region: "asia",
    short: "Delhi",
    country: "India",
    aliases: ["Delhi", "Lodhi Garden", "Lutyens' Delhi"],
  },
  "london-bankside": {
    city: "London",
    lat: 51.508,
    lon: -0.099,
    timezone: "Europe/London",
    flavor: "a warehouse loft across the Thames to St Paul's, tea and biscuits and a soft minor ballad",
    region: "europe",
    country: "United Kingdom",
    aliases: ["UK", "England", "Bankside", "the Thames"],
  },
  "nyc-central-park": {
    city: "New York",
    lat: 40.776,
    lon: -73.965,
    timezone: "America/New_York",
    flavor: "a sunroom over Central Park, tea and an easy swing",
    region: "americas",
    country: "United States",
    aliases: ["New York City", "NYC", "USA"],
  },
  "biscayne-stiltsville": {
    city: "Biscayne Bay",
    lat: 25.655,
    lon: -80.177,
    timezone: "America/New_York",
    flavor: "a chart nook aboard a boat off Stiltsville, cafecito and a breezy bossa",
    region: "americas",
    country: "United States",
    aliases: ["Miami", "Florida", "Stiltsville", "Key Biscayne"],
  },
  "sedona-oak-creek": {
    city: "Sedona",
    lat: 34.87,
    lon: -111.761,
    timezone: "America/Phoenix",
    flavor: "an adobe loggia over the red rocks, coffee and a slow harp ballad",
    region: "americas",
    country: "United States",
    aliases: ["Arizona", "Oak Creek Canyon", "Red Rock Country"],
  },
};

// --- Rewriting a quick scene for the weather -----------------------------------

interface Line {
  name: string;
  comp: string;
  args: string[];
}

const parseLine = (l: string): Line | null => {
  const m = /^([A-Za-z_]\w*) = ([A-Za-z_]\w*)\((.*)\)$/.exec(l);
  return m ? { name: m[1]!, comp: m[2]!, args: splitArgs(m[3]!) } : null;
};
const call = (name: string, comp: string, args: string[]) => `${name} = ${comp}(${args.join(", ")})`;
const list = (a: string | undefined) =>
  a?.startsWith("[")
    ? a
        .slice(1, -1)
        .split(",")
        .map((x) => x.trim())
        .filter(Boolean)
    : [];
const str = (s: string) => JSON.stringify(s);
const num = (n: number) => String(Math.round(n * 100) / 100);
const firstStr = (l: Line) => {
  try {
    return JSON.parse(l.args[0] ?? '""') as string;
  } catch {
    return "";
  }
};

/** A chip about the weather (its label or request names rain, snow, a storm…). */
const WEATHER_WORDS = /\b(rain|drizzle|snow|storm|pour|downpour|blizzard)/i;

/** Chips that fit the weather: change it, or stop it, or bring some. */
function weatherChips(w: LocalWeather): [string, string][] {
  if (w.rain > 0)
    return [
      ["let it pour", "Make the rain heavier, with the rain sounds up"],
      ["clear the rain", "Stop the rain"],
    ];
  if (w.snow > 0)
    return [
      ["heavier snow", "Make it snow harder"],
      ["stop the snow", "Stop the snow"],
    ];
  return [
    ["bring the rain", "Start a light rain on the window"],
    ["make it snow", "Make it snow outside"],
  ];
}

/** A chip that moves the clock (its request names an hour: "Make it 8pm…"). */
const TIME_WORDS = /Make it \d{1,2}\s?(am|pm)/i;

/** The next part of the day after `hour`: a chip that jumps ahead to it. */
function timeChip(hour: number): [string, string] {
  const h = ((hour % 24) + 24) % 24;
  if (h >= 20 || h < 5) return ["fast-forward to dawn", "Make it 6am, with the first light"];
  if (h < 11) return ["skip to golden hour", "Make it 6pm, golden hour"];
  if (h < 17) return ["stay for sunset", "Make it 6pm, as the sun goes down"];
  return ["stay past midnight", "Make it 1am, with the lamp low"];
}

/** A local hour (14.25) as the clock reads: "2:15 pm". */
export const fmtHour = (h: number) => {
  const hh = Math.floor(h) % 24;
  const mm = String(Math.min(59, Math.round((h % 1) * 60))).padStart(2, "0");
  return `${hh % 12 === 0 ? 12 : hh % 12}:${mm} ${hh < 12 ? "am" : "pm"}`;
};

/**
 * A quick scene in its city right now: the place's live clock (from `hour`,
 * its local hour now), the weather at the window, Beds to match (rain plays
 * the rain Bed; snow brings a fire or wind), weather chips that fit, a time
 * chip for the next part of the day, and a
 * title and request that say so. The stickies and the music stay as designed.
 */
export function localScene(
  scene: { program: string; title: string; prompt: string },
  place: QuickPlace,
  w: LocalWeather,
  hour: number,
): { program: string; title: string; prompt: string } {
  const src = scene.program.split("\n");
  const parsed = src.map(parseLine);
  const byName = new Map(parsed.filter((l): l is Line => !!l).map((l) => [l.name, l]));
  const isWeather = (n: string) => ["Rain", "Snow", "Clouds"].includes(byName.get(n)?.comp ?? "");
  const rainBeds = new Set([...byName.values()].filter((l) => l.comp === "Bed" && firstStr(l) === "rain").map((l) => l.name));
  const bedKinds = new Set([...byName.values()].filter((l) => l.comp === "Bed").map(firstStr));
  // Rain or snow (which bring their own cloud), else cloud alone, else a clear sky.
  const falling =
    w.rain > 0
      ? call("weather", "Rain", [num(w.rain), num(w.wind)])
      : w.snow > 0
        ? call("weather", "Snow", [num(w.snow)])
        : w.cloud > 0
          ? call("weather", "Clouds", [num(w.cloud)])
          : null;
  const rainLevel = num(0.15 + w.rain * 0.4);
  const title = `${place.city}, right now`;
  const chips = weatherChips(w);
  let chip = 0;

  const out: string[] = [];
  src.forEach((text, i) => {
    const l = parsed[i];
    if (!l) return void out.push(text);
    if (l.comp === "Room") return void out.push(call(l.name, "Room", [str(title), ...l.args.slice(1)]));
    if (l.comp === "Scene") {
      const overlays = list(l.args[2]).filter((n) => !isWeather(n));
      if (falling) overlays.push("weather");
      out.push(call(l.name, "Scene", [l.args[0]!, num(hour), `[${overlays.join(", ")}]`, str(place.timezone)]));
      if (falling) out.push(falling);
      return;
    }
    if (l.comp === "Rain" || l.comp === "Snow" || l.comp === "Clouds") return;
    if (l.comp === "Track") {
      let beds = list(l.args[3]);
      const added: string[] = [];
      if (w.rain > 0) {
        if (!beds.some((b) => rainBeds.has(b))) added.push(call("rainfall", "Bed", [str("rain"), rainLevel]));
      } else beds = beds.filter((b) => !rainBeds.has(b));
      if (w.snow > 0 && !bedKinds.has("fireplace") && !bedKinds.has("wind")) added.push(call("chill", "Bed", [str("wind"), "0.3"]));
      beds.push(...added.map((a) => a.split(" = ")[0]!));
      const args = [...l.args];
      args[3] = `[${beds.join(", ")}]`;
      out.push(call(l.name, "Track", args));
      out.push(...added);
      return;
    }
    if (l.comp === "Bed" && rainBeds.has(l.name)) {
      if (w.rain > 0) out.push(call(l.name, "Bed", [l.args[0]!, rainLevel]));
      return;
    }
    if (l.comp === "Suggest" && TIME_WORDS.test(text)) {
      const [label, request] = timeChip(hour);
      return void out.push(call(l.name, "Suggest", [str(label), `@ToAssistant(${str(request)})`]));
    }
    if (l.comp === "Suggest" && WEATHER_WORDS.test(text)) {
      const [label, request] = chips[Math.min(chip++, chips.length - 1)]!;
      return void out.push(call(l.name, "Suggest", [str(label), `@ToAssistant(${str(request)})`]));
    }
    out.push(text);
  });

  const prompt = `${place.city} right now: ${w.label}, ${fmtHour(hour)} · ${place.flavor}`;
  return { program: out.join("\n"), title, prompt };
}
