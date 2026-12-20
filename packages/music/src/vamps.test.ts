import { describe, expect, it } from "vitest";
import { STANDARDS } from "./standards";

const mod12 = (n: number) => ((n % 12) + 12) % 12;

/**
 * Root motions (in semitones, upwards) from a Vamp's last chord back to its
 * first that sound like it comes home: staying put, a step up into a ii,
 * up a fourth (V–I), up a fifth (plagal), down a minor third (I–vi),
 * down a whole step (i–♭VII) and down a half step (a tritone sub).
 */
const LOOPS_HOME = new Set([0, 2, 5, 7, 9, 10, 11]);

describe("Vamps", () => {
  for (const s of STANDARDS) {
    describe(s.title, () => {
      it("has a main Vamp and at most one second Vamp", () => {
        expect(s.vamps.length).toBeGreaterThanOrEqual(1);
        expect(s.vamps.length).toBeLessThanOrEqual(2);
      });

      s.vamps.forEach((v, i) => {
        const name = i === 0 ? "main" : "second";

        it(`${name} Vamp is 4 or 8 bars taken from its Changes`, () => {
          expect([4, 8]).toContain(v.bars.length);
          expect(v.start).toBeGreaterThanOrEqual(0);
          expect(v.start + v.bars.length).toBeLessThanOrEqual(s.bars.length);
          expect(v.bars).toEqual(s.bars.slice(v.start, v.start + v.bars.length));
        });

        it(`${name} Vamp loops back into its first bar`, () => {
          const last = v.bars[v.bars.length - 1]!.at(-1)!;
          const first = v.bars[0]![0]!;
          expect(LOOPS_HOME).toContain(mod12(first.degree - last.degree));
        });
      });

      it("has two different Vamps when it has two", () => {
        if (s.vamps.length < 2) return;
        expect(s.vamps[1]!.bars).not.toEqual(s.vamps[0]!.bars);
      });
    });
  }
});
