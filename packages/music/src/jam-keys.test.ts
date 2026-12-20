import { describe, expect, it } from "vitest";
import { JAM_LAYOUT, JAM_MIDI_HIGH, JAM_MIDI_LOW, jamLights, jamSemis, keyToMidi } from "./jam-keys";

describe("the Jam's key layout", () => {
  it("lays the white keys from q, the note under the tonic, along the home row", () => {
    expect(JAM_LAYOUT.white).toEqual([
      ["q", -1],
      ["a", 0],
      ["s", 2],
      ["d", 4],
      ["f", 5],
      ["g", 7],
      ["h", 9],
      ["j", 11],
      ["k", 12],
      ["l", 14],
      [";", 16],
      ["'", 17],
    ]);
  });

  it("puts each black key between the white key to its left and the next, two then three", () => {
    expect(JAM_LAYOUT.black.map(([letter]) => letter).join("")).toBe("wetyuop");
    for (const [, semis, left] of JAM_LAYOUT.black) {
      const [, below] = JAM_LAYOUT.white[left]!;
      const [, above] = JAM_LAYOUT.white[left + 1]!;
      expect(semis).toBe(below + 1);
      expect(above).toBe(below + 2);
    }
  });

  it("finds a key's semitones, shifted punctuation included", () => {
    expect(jamSemis("a")).toBe(0);
    expect(jamSemis("q")).toBe(-1);
    expect(jamSemis("w")).toBe(1);
    expect(jamSemis("A")).toBe(0);
    expect(jamSemis(":")).toBe(16);
    expect(jamSemis('"')).toBe(17);
    expect(jamSemis("z")).toBeUndefined();
    expect(jamSemis(" ")).toBeUndefined();
  });
});

describe("keyToMidi", () => {
  it("plays a as the tonic at or below middle C", () => {
    expect(keyToMidi("a", false, 0, 0)).toBe(60);
    expect(keyToMidi("a", false, 7, 0)).toBe(55);
    expect(keyToMidi("q", false, 0, 0)).toBe(59);
    expect(keyToMidi("'", false, 0, 0)).toBe(77);
  });

  it("steps by the octave, and a shifted key plays an octave up", () => {
    expect(keyToMidi("a", false, 0, -2)).toBe(36);
    expect(keyToMidi("a", false, 0, 2)).toBe(84);
    expect(keyToMidi("a", true, 0, 0)).toBe(72);
    expect(keyToMidi("A", false, 0, 0)).toBe(72);
    expect(keyToMidi(":", false, 0, 0)).toBe(88);
  });

  it("folds a note past the piano's ends an octave in", () => {
    // B: a sits on 59, and ' up two octaves and shifted would be 112.
    expect(keyToMidi("'", true, 11, 2)).toBe(100);
    // D♭: q sits on 48, three octaves down would be 12.
    expect(keyToMidi("q", false, 1, -3)).toBe(JAM_MIDI_LOW);
    expect(keyToMidi("q", false, 1, -2)).toBe(JAM_MIDI_LOW);
    expect(keyToMidi("k", true, 0, 2)).toBe(JAM_MIDI_HIGH);
  });

  it("answers null for a key that isn't a note", () => {
    expect(keyToMidi("z", false, 0, 0)).toBeNull();
    expect(keyToMidi("n", true, 0, 0)).toBeNull();
  });
});

describe("jamLights", () => {
  it("lights the chord sounding now, then the pentatonic, and dims the rest", () => {
    // C major, over G7 (G B D F).
    expect(jamLights(0, false, [7, 11, 2, 5])).toEqual([
      "scale",
      "out",
      "chord",
      "out",
      "scale",
      "chord",
      "out",
      "chord",
      "out",
      "scale",
      "out",
      "chord",
    ]);
  });

  it("counts from the tonic, in the minor pentatonic for a minor Song", () => {
    // A minor (tonic 9), no chord yet: A C D E G.
    const lights = jamLights(9, true, []);
    expect([0, 3, 5, 7, 10].map((semis) => lights[semis])).toEqual(["scale", "scale", "scale", "scale", "scale"]);
    expect(lights.filter((l) => l === "scale")).toHaveLength(5);
    expect(lights[11]).toBe("out");
  });
});
