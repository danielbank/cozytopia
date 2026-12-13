import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SAMPLE_NOTES } from "./sampleMaps";

describe("sampled Instruments", () => {
  it("ships every mapped note as Opus and AAC", () => {
    for (const [name, notes] of Object.entries(SAMPLE_NOTES)) {
      for (const n of notes) {
        for (const ext of ["webm", "m4a"]) {
          const file = join(process.cwd(), "public", "instruments", name, `${n.replace("#", "s")}.${ext}`);
          expect(existsSync(file), file).toBe(true);
        }
      }
    }
  });
});
