import { describe, expect, it } from "vitest";
import { RECORDED_SCENES } from "./scenes";
import { QUICK_PLACES, localScene, weatherFrom, type Conditions } from "./localWeather";

const calm: Conditions = { code: 0, precipitation: 0, snowfall: 0, windSpeed: 0, windDirection: 0, isDay: false };
const w = (c: Partial<Conditions>) => weatherFrom({ ...calm, ...c });

describe("a city's conditions, as the room's weather", () => {
  it("clear or cloudy skies: a clear window", () => {
    for (const code of [0, 1, 2, 3, 45]) {
      expect(w({ code }), String(code)).toMatchObject({ rain: 0, snow: 0 });
    }
    expect(w({ code: 0 }).label).toBe("clear");
    expect(w({ code: 3 }).label).toBe("overcast");
    expect(w({ code: 45 }).label).toBe("fog");
  });

  it("drizzle is a soft rain, a downpour a heavy one", () => {
    const drizzle = w({ code: 51 });
    const light = w({ code: 61 });
    const heavy = w({ code: 65 });
    expect(drizzle.rain).toBeGreaterThan(0);
    expect(drizzle.rain).toBeLessThan(light.rain);
    expect(light.rain).toBeLessThan(heavy.rain);
    expect(heavy.rain).toBeGreaterThanOrEqual(0.8);
    expect([drizzle.snow, light.snow, heavy.snow]).toEqual([0, 0, 0]);
    expect(drizzle.label).toBe("drizzle");
    expect(heavy.label).toBe("heavy rain");
  });

  it("snow is snow, never rain", () => {
    for (const code of [71, 73, 75, 77, 85, 86]) {
      const s = w({ code });
      expect(s.snow, String(code)).toBeGreaterThan(0);
      expect(s.rain, String(code)).toBe(0);
    }
    expect(w({ code: 75 }).snow).toBeGreaterThan(w({ code: 71 }).snow);
  });

  it("a thunderstorm pours", () => {
    expect(w({ code: 95 }).rain).toBeGreaterThanOrEqual(0.9);
    expect(w({ code: 95 }).label).toBe("thunderstorm");
  });

  it("a code it doesn't know still rains if rain is falling", () => {
    expect(w({ code: 42, precipitation: 2 }).rain).toBeGreaterThan(0);
  });

  it("wind from the west blows right, from the east blows left, harder slants more", () => {
    expect(w({ windSpeed: 0 }).wind).toBe(0);
    expect(w({ windSpeed: 20, windDirection: 270 }).wind).toBeGreaterThan(0);
    expect(w({ windSpeed: 20, windDirection: 90 }).wind).toBeLessThan(0);
    expect(Math.abs(w({ windSpeed: 40, windDirection: 270 }).wind)).toBeGreaterThan(Math.abs(w({ windSpeed: 10, windDirection: 270 }).wind));
    expect(Math.abs(w({ windSpeed: 200, windDirection: 270 }).wind)).toBeLessThanOrEqual(1);
  });
});


const scene = (id: string) => RECORDED_SCENES.find((s) => s.id === id)!;
const CLEAR = { rain: 0, snow: 0, wind: 0.1, label: "clear" };
const RAIN = { rain: 0.62, snow: 0, wind: -0.4, label: "rain" };
const SNOW = { rain: 0, snow: 0.55, wind: 0.2, label: "snow" };

const lines = (program: string) => program.split("\n");
const stmt = (program: string, comp: string) => lines(program).filter((l) => new RegExp(`^\\w+ = ${comp}\\(`).test(l));
/** Every name the program uses is defined, and every statement but the root is used. */
function wellFormed(program: string) {
  const defined = lines(program).map((l) => /^(\w+) = /.exec(l)?.[1]);
  expect(defined.every(Boolean), "one statement per line").toBe(true);
  const refs = new Set(
    lines(program).flatMap((l) =>
      [...l.replace(/"(?:[^"\\]|\\.)*"/g, '""').matchAll(/\[([^\]]*)\]/g)].flatMap((m) => m[1]!.split(",").map((x) => x.trim()).filter((x) => /^[a-z_]\w*$/i.test(x))),
    ),
  );
  for (const l of lines(program)) {
    const args = /^root = Room\("(?:[^"\\]|\\.)*", (.*)\)$/.exec(l)?.[1];
    if (args) args.split(",").map((x) => x.trim()).forEach((x) => refs.add(x));
  }
  for (const r of refs) expect(defined, `uses ${r}`).toContain(r);
  for (const d of defined.slice(1)) expect(refs, `defines ${d} but never uses it`).toContain(d);
}

describe("a quick scene, in its city's weather right now", () => {
  it("clear in Tokyo: no rain at the window or in the Beds, a chip to bring it, the live clock", () => {
    const out = localScene(scene("rainy-tokyo-2am"), QUICK_PLACES["rainy-tokyo-2am"]!, CLEAR, 14.5);
    wellFormed(out.program);
    expect(stmt(out.program, "Rain")).toEqual([]);
    expect(stmt(out.program, "Snow")).toEqual([]);
    expect(stmt(out.program, "Bed").some((l) => l.includes('"rain"'))).toBe(false);
    expect(stmt(out.program, "Scene")[0]).toBe('scene = Scene("kachidoki-panoramic-nook", 14.5, [lamp, tea], "Asia/Tokyo")');
    expect(out.program).not.toMatch(/rain gets heavier/);
    expect(stmt(out.program, "Suggest").some((l) => /bring the rain/.test(l))).toBe(true);
    expect(out.program.split("\n")[0]).toBe('root = Room("Tokyo, right now", scene, track, board, radio)');
    expect(out.title).toBe("Tokyo, right now");
    expect(out.prompt).toMatch(/^Tokyo right now: clear/);
  });

  it("rain at the snowy teahouse: the snow stops, rain falls with the wind, the rain Bed plays", () => {
    const out = localScene(scene("snowy-teahouse"), QUICK_PLACES["snowy-teahouse"]!, RAIN, 9);
    wellFormed(out.program);
    expect(stmt(out.program, "Snow")).toEqual([]);
    expect(stmt(out.program, "Rain")).toEqual(["weather = Rain(0.62, -0.4)"]);
    expect(stmt(out.program, "Bed").some((l) => l.includes('"rain"'))).toBe(true);
    expect(stmt(out.program, "Suggest").some((l) => /snow/i.test(l))).toBe(false);
  });

  it("snow in Paris: the rain stops (and its Bed), snow falls, something warm or windy plays", () => {
    const out = localScene(scene("paris-opera"), QUICK_PLACES["paris-opera"]!, SNOW, 21);
    wellFormed(out.program);
    expect(stmt(out.program, "Rain")).toEqual([]);
    expect(stmt(out.program, "Snow")).toEqual(["weather = Snow(0.55)"]);
    expect(stmt(out.program, "Bed").some((l) => l.includes('"rain"'))).toBe(false);
    expect(stmt(out.program, "Bed").some((l) => /"(fireplace|wind)"/.test(l))).toBe(true);
    expect(stmt(out.program, "Suggest").some((l) => /rain|pour/i.test(l))).toBe(false);
  });

  it("every quick scene, in every weather, stays a well-formed program with its stickies and music", () => {
    for (const s of RECORDED_SCENES) {
      for (const weather of [CLEAR, RAIN, SNOW]) {
        const out = localScene(s, QUICK_PLACES[s.id]!, weather, 12);
        wellFormed(out.program);
        expect(stmt(out.program, "Sticky")).toEqual(stmt(s.program, "Sticky"));
        expect(stmt(out.program, "Player")).toEqual(stmt(s.program, "Player"));
      }
    }
  });
});

describe("time chips, in the city's hour", () => {
  const timeChip = (program: string) => stmt(program, "Suggest").filter((l) => /Make it \d{1,2}\s?(am|pm)/i.test(l));

  it("offer the next part of the day, never one already gone", () => {
    const maui = scene("foggy-bay");
    const at = (hour: number) => timeChip(localScene(maui, QUICK_PLACES["foggy-bay"]!, CLEAR, hour).program);
    expect(at(22)).toEqual(['dusk = Suggest("fast-forward to dawn", @ToAssistant("Make it 6am, with the first light"))']);
    expect(at(2)[0]).toMatch(/dawn/);
    expect(at(9)[0]).toMatch(/golden hour/);
    expect(at(14)[0]).toMatch(/sunset/);
    expect(at(18.5)[0]).toMatch(/midnight/);
  });

  it("every scene keeps its chips (one time chip each), whatever the hour", () => {
    for (const s of RECORDED_SCENES) {
      for (const hour of [1, 9, 14, 19]) {
        const out = localScene(s, QUICK_PLACES[s.id]!, CLEAR, hour);
        wellFormed(out.program);
        expect(stmt(out.program, "Suggest")).toHaveLength(stmt(s.program, "Suggest").length);
        expect(timeChip(out.program), `${s.id} at ${hour}`).toHaveLength(1);
      }
    }
  });
});
