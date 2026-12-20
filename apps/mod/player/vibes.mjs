import { VIBE_NAMES } from "../plugin/hooks/vibe-names.mjs";

// The Station's named Vibes, the settings a Vibe written from words may
// change, and checking such a patch before the engine takes it.

/**
 * Each named Vibe is the engine's default with these settings on top, so a
 * name always sounds the same. The first is the Station's default.
 */
export const NAMED_VIBES = {
  rainy: {
    standard: "autumn-leaves",
    mood: "minor",
    bpm: 85,
    parts: { keys: true, bass: true, drums: true, lead: true },
    keysTone: "piano",
    leadVoice: "vibes",
    kit: "auto",
    beds: { rain: 0.35, crackle: 0.3, fireplace: 0, wind: 0 },
    colour: 0.4,
    warmth: 0.45,
  },
  "late-night": {
    standard: "round-midnight",
    mood: "minor",
    bpm: 74,
    parts: { keys: true, bass: true, drums: true, lead: false },
    keysTone: "rhodes",
    kit: "brushes",
    beds: { rain: 0, crackle: 0.4, fireplace: 0, wind: 0 },
    colour: 0.6,
    focus: 0.8,
    warmth: 0.3,
  },
  "deep-focus": {
    standard: "blue-in-green",
    mood: "minor",
    bpm: 72,
    parts: { keys: true, bass: true, drums: true, lead: false },
    keysTone: "pad",
    kit: "brushes",
    beds: { rain: 0.25, crackle: 0, fireplace: 0, wind: 0 },
    colour: 0.5,
    focus: 1,
    steady: true,
    warmth: 0.35,
  },
  bossa: {
    standard: "corcovado",
    mood: "major",
    bpm: 84,
    parts: { keys: true, bass: true, drums: true, lead: true },
    keysTone: "rhodes",
    leadVoice: "flute",
    kit: "beat",
    beds: { rain: 0, crackle: 0.2, fireplace: 0, wind: 0.15 },
    colour: 0.45,
    warmth: 0.6,
  },
  sunny: {
    standard: "fly-me-to-the-moon",
    mood: "major",
    bpm: 88,
    parts: { keys: true, bass: true, drums: true, lead: true },
    keysTone: "jrhodes",
    leadVoice: "flute",
    kit: "beat",
    beds: { rain: 0, crackle: 0.15, fireplace: 0, wind: 0 },
    colour: 0.35,
    focus: 0.5,
    warmth: 0.7,
  },
  fireside: {
    standard: "misty",
    mood: "major",
    bpm: 72,
    parts: { keys: true, bass: true, drums: true, lead: true },
    keysTone: "piano",
    leadVoice: "vibes",
    kit: "brushes",
    beds: { rain: 0, crackle: 0.3, fireplace: 0.4, wind: 0 },
    colour: 0.5,
    warmth: 0.4,
  },
};
export const DEFAULT_NAME = VIBE_NAMES[0][0];
{
  const named = Object.keys(NAMED_VIBES).join(",");
  const listed = VIBE_NAMES.map(([n]) => n).join(",");
  if (named !== listed) throw new Error(`vibes.mjs names ${named}, but the mod's vibe-names.mjs lists ${listed}`);
}

const num = (min, max, what, int = false) => ({ kind: "number", min, max, int, what });
const oneOf = (values, what) => ({ kind: "enum", values, what });
const flag = (what) => ({ kind: "boolean", what });
const group = (keys, item) => ({ kind: "group", keys, item });

/**
 * Every setting words may change, with its range and what it does. `stay`
 * and the Hook are left out: other commands own them.
 */
export const SETTINGS = {
  standard: {
    kind: "standard",
    what: "the Standard the radio is anchored on (it plays next); Songs then roam among Standards of the same mood",
  },
  mood: oneOf(["major", "minor"], "which Standards the radio plays"),
  key: { kind: "key", what: "tonic pitch class 0–11 (0 = C) to play in, or null for each Standard's usual key" },
  bpm: num(70, 92, "tempo; each Song plays within ±8 of it"),
  swing: num(0.54, 0.67, "where the offbeat lands: 0.54 near-straight … 0.67 triplet"),
  swingStyle: oneOf(["16th", "8th"], "16th: MPC swing (the e and a move); 8th: the & moves"),
  bounce: num(0, 5, "0 straight-ahead … 5 bounciest; picks the drum groove", true),
  warmth: num(0, 1, "tone: 0 dark and muffled … 1 open and bright"),
  density: num(0, 1, "Busy-ness: how many notes each player plays in a bar"),
  colour: num(0, 1, "Colour: how rich the chords are, 0 plain … 1 jazzy (extensions, reharmonizing, tritone substitutions)"),
  keysTone: oneOf(
    ["piano", "osiris", "rhodes", "jrhodes", "pad"],
    "the keys' instrument (osiris: a dusty electric piano; jrhodes: a brighter Rhodes; pad: a soft synth pad)",
  ),
  leadVoice: oneOf(["flute", "vibes", "harp"], "the Lead's instrument"),
  bassSound: oneOf(["synth", "electric", "sneakybass"], "the bass's instrument"),
  parts: group(["keys", "bass", "drums", "lead"], flag("whether this player plays (the Lineup)")),
  mix: group(["keys", "bass", "drums", "lead"], num(0, 1, "this player's level (0.75 is the default balance)")),
  beds: group(["rain", "crackle", "fireplace", "wind"], num(0, 1, "ambience level (crackle is vinyl crackle)")),
  laidBack: num(0, 1, "0 on the beat … 1 the players a little behind the drums"),
  intensity: num(0, 1, "0 hushed … 1 cooking"),
  steady: flag("hold the intensity flat instead of building and settling"),
  leadTalk: num(0, 1, "the Lead: 0 sparse … 1 chatty"),
  leadRoam: num(0, 1, "the Lead: 0 close to the tune … 1 wandering"),
  room: num(0, 1, "reverb: 0 dry … 1 roomy"),
  wobble: num(0, 1, "tape wobble"),
  focus: num(0, 1, "0 lively … 1 deep focus: how often something new happens (fills, the Lead coming in and out)"),
  kit: oneOf(["auto", "beat", "brushes"], "the drum kit (auto: brushes for ballads and a hushed band)"),
};

const round = (n) => Math.round(n * 1000) / 1000;

function checkValue(spec, v, standards) {
  switch (spec.kind) {
    case "number":
      if (typeof v !== "number" || !Number.isFinite(v)) throw new Error("not a number");
      return spec.int ? Math.round(Math.min(spec.max, Math.max(spec.min, v))) : round(Math.min(spec.max, Math.max(spec.min, v)));
    case "boolean":
      if (typeof v !== "boolean") throw new Error("not true or false");
      return v;
    case "enum":
      if (!spec.values.includes(v)) throw new Error(`not one of ${spec.values.join(", ")}`);
      return v;
    case "key":
      if (v === null) return null;
      if (!Number.isInteger(v) || v < 0 || v > 11) throw new Error("not 0–11 or null");
      return v;
    case "standard":
      if (!standards.some((s) => s.id === v)) throw new Error("not a known Standard");
      return v;
  }
}

/** The patch with only known settings, in range; throws on anything else. */
export function checkPatch(patch, standards) {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) throw new Error("the patch isn't an object");
  const out = {};
  for (const [k, v] of Object.entries(patch)) {
    const spec = SETTINGS[k];
    if (!spec) throw new Error(`${k} isn't a setting that can be changed`);
    try {
      if (spec.kind === "group") {
        if (!v || typeof v !== "object") throw new Error("not an object");
        out[k] = {};
        for (const [g, gv] of Object.entries(v)) {
          if (!spec.keys.includes(g)) throw new Error(`${g} isn't one of ${spec.keys.join(", ")}`);
          out[k][g] = checkValue(spec.item, gv, standards);
        }
      } else out[k] = checkValue(spec, v, standards);
    } catch (e) {
      throw new Error(`${k}: ${e.message}`);
    }
  }
  return out;
}

/** The settings that differ between two Vibes, flattened (`beds.rain`). */
export function changes(before, after) {
  const out = [];
  for (const [k, spec] of Object.entries(SETTINGS)) {
    if (spec.kind === "group") {
      for (const g of spec.keys)
        if (before[k]?.[g] !== after[k]?.[g]) out.push({ key: `${k}.${g}`, from: before[k]?.[g], to: after[k]?.[g] });
    } else if (before[k] !== after[k]) out.push({ key: k, from: before[k], to: after[k] });
  }
  return out;
}

/** The part of a Vibe words may change, for the model to read. */
export const settable = (vibe) => Object.fromEntries(Object.keys(SETTINGS).map((k) => [k, vibe[k]]));
