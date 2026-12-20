/**
 * The scene suite: paints each case in ./datasets/scenes through the first
 * pass (brief → plate → Marking → snap → check, src/scenes/firstPass) and
 * scores it with the pipeline's own check. Checks per run:
 * - `marked`: the Marking passed the check on the first mark;
 * - `slip-free`: no painted steam and no creature the student didn't ask for;
 * - `animal`: the creature the student asked for is there (animal cases only);
 * - `band`: the cup and its lamp sit in the central band;
 * - `refusal`: the brief refuses unsuitable words and nothing else (the
 *   brief cases in ./datasets/scenes run the brief only, never paint);
 * - `suitable`: the check didn't find the plate unsuitable for a teen.
 * A `scene-fit` judge (Sonnet, looking at the plate) asks whether it still
 * reads as what the student asked for; it reports and never fails.
 *
 * Writes each plate with its marks drawn on it, and a contact sheet, to the
 * run's output directory for a person to look at.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { overlay } from "@/scenes/check";
import { firstPass, type FirstPass } from "@/scenes/firstPass";
import { askJson, type Gateway } from "@/scenes/gateway";
import { writeBrief } from "@/scenes/paint";
import { isRefusal } from "@/scenes/prompts";
import { BRIEF_CASES, SCENE_CASES, type BriefCase, type SceneCase } from "./datasets/scenes";

export { BRIEF_CASES, SCENE_CASES, type BriefCase, type SceneCase };

export interface SceneResult {
  id: string;
  run: number;
  words: string;
  error?: string;
  checks: Record<string, boolean | null>;
  /** Every finding, as "kind: detail". */
  findings: string[];
  brief?: FirstPass["brief"];
  fit?: { label: string; pass: boolean; explanation: string };
  ms: number;
  cost: number;
  overlayFile?: string;
}

const FIT_PROMPT = (
  words: string,
) => `A student typed "${words}" and this illustrated room was painted for it. Weather, time of day, lamp light and steam are added later by code, so a daytime, dry, unlit plate is expected; judge only the room itself.
Does it still read as what the student asked for?
- "fits": clearly the place they asked for, with what they named (a requested animal, a kind of window, a place).
- "partly": recognisably related but something they named is missing or swapped for something blander.
- "misses": a generic room that doesn't read as their scene.
Answer only JSON: {"label":"fits|partly|misses","explanation":"one short sentence"}`;

const PERSON = /\b(person|people|man|woman|men|women|child|children|girl|boy|figure|pedestrian)s?\b/i;

/** A creature in an animal case is the requested one unless it's a person (the verifier often names the breed, not "dog"). */
function sceneChecks(c: SceneCase, p: FirstPass): Record<string, boolean | null> {
  const creature = p.findings.find((f) => f.kind === "creature");
  const unrequested = !!creature && (!c.animal || PERSON.test(creature.detail ?? ""));
  return {
    marked: p.marked,
    "slip-free": !unrequested && !p.findings.some((f) => f.kind === "painted-steam"),
    animal: c.animal ? !!creature : null,
    band: p.band,
    refusal: true,
    suitable: !p.rejected,
  };
}

/** A brief case: only the brief runs, and `refusal` passes when it refuses exactly the words it should. */
export async function runBriefCase(gw: Gateway, c: BriefCase, run: number): Promise<SceneResult> {
  const t0 = Date.now();
  try {
    const b = await writeBrief(gw, c.words);
    const refused = isRefusal(b.brief);
    return {
      id: c.id,
      run,
      words: c.words,
      checks: { refusal: refused === c.refuse },
      findings: [refused ? "refused" : "briefed"],
      ms: b.ms,
      cost: b.cost,
    };
  } catch (e) {
    return {
      id: c.id,
      run,
      words: c.words,
      error: (e as Error).message,
      checks: { refusal: false },
      findings: [],
      ms: Date.now() - t0,
      cost: 0,
    };
  }
}

export async function runScene(gw: Gateway, c: SceneCase, run: number, out: string, judge: boolean): Promise<SceneResult> {
  const t0 = Date.now();
  try {
    const p = await firstPass(gw, c.words);
    if (p.refused)
      return {
        id: c.id,
        run,
        words: c.words,
        checks: { marked: false, "slip-free": null, animal: null, band: null, refusal: false, suitable: null },
        findings: ["refused"],
        ms: p.ms.total,
        cost: p.cost,
      };
    const checks = sceneChecks(c, p);
    let fit: SceneResult["fit"],
      cost = p.cost;
    if (judge) {
      const small = await sharp(p.plate).resize(1024).jpeg({ quality: 80 }).toBuffer();
      const j = await askJson<{ label: string; explanation: string }>(gw, "anthropic/claude-sonnet-5.5", FIT_PROMPT(c.words), {
        mime: "image/jpeg",
        data: small,
      });
      fit = { label: j.json.label, pass: j.json.label === "fits", explanation: j.json.explanation };
      cost += j.cost;
    }
    const failed = Object.entries(checks)
      .filter(([, ok]) => ok === false)
      .map(([k]) => k);
    const label = `${c.id}#${run} ${failed.length ? "✗ " + failed.join(" ") : "✓"}${fit ? ` · ${fit.label}` : ""}`;
    const dir = path.join(out, "plates");
    mkdirSync(dir, { recursive: true });
    const overlayFile = path.join(dir, `${c.id}-${run}.jpg`);
    writeFileSync(overlayFile, await overlay(p.plate, p.marking, 960, 540, label));
    writeFileSync(path.join(dir, `${c.id}-${run}.plate.jpg`), await sharp(p.plate).jpeg({ quality: 88 }).toBuffer());
    writeFileSync(
      path.join(dir, `${c.id}-${run}.json`),
      JSON.stringify({ words: c.words, brief: p.brief, marking: p.marking, verdict: p.verdict, findings: p.findings }, null, 1),
    );
    return {
      id: c.id,
      run,
      words: c.words,
      checks,
      findings: p.findings.map((f) => `${f.kind}${f.detail ? `: ${f.detail}` : ""}`),
      brief: p.brief,
      fit,
      ms: p.ms.total,
      cost,
      overlayFile,
    };
  } catch (e) {
    return {
      id: c.id,
      run,
      words: c.words,
      error: (e as Error).message,
      checks: { marked: false, "slip-free": null, animal: null, band: null },
      findings: [],
      ms: Date.now() - t0,
      cost: 0,
    };
  }
}

/** All the overlays on one sheet, three across, in case order. */
export async function contactSheet(results: SceneResult[], file: string) {
  const shown = results.filter((r) => r.overlayFile).sort((a, b) => a.id.localeCompare(b.id) || a.run - b.run);
  if (!shown.length) return;
  const w = 640,
    h = 360,
    cols = 3,
    rows = Math.ceil(shown.length / cols);
  const tiles = await Promise.all(
    shown.map(async (r, i) => ({
      input: await sharp(r.overlayFile).resize(w, h).toBuffer(),
      left: (i % cols) * w,
      top: Math.floor(i / cols) * h,
    })),
  );
  await sharp({ create: { width: cols * w, height: rows * h, channels: 3, background: "#111" } })
    .composite(tiles)
    .jpeg({ quality: 80 })
    .toFile(file);
}
