import { describe, expect, it } from "vitest";
import { RECORDED_SCENES } from "../scenes";
import { makeSticky, makeVibe } from "../board/model";
import { agentsDoc } from "./agentsDoc";
import { aiMessage } from "./message";
import { linkFor, readFragment, readSnapshot, writeSnapshot } from "./snapshot";

const TODAY = "2026-12-12";
const NOW = Date.parse("2026-12-12T15:00:00");
const OPTS = { today: TODAY, now: NOW, sceneIds: RECORDED_SCENES.map((s) => s.id), defaultScene: RECORDED_SCENES[0]!.id };
const SITE = "https://cozytopia.app";

describe("Copy for your AI", () => {
  const snapshot = writeSnapshot({
    scene: RECORDED_SCENES[1]!.id,
    program: RECORDED_SCENES[1]!.program,
    hand: {},
    stickies: [makeVibe(), makeSticky({ id: "a", text: "## Notes\n- [ ] read ch. 7", origin: "user" })],
    roughDay: null,
    today: TODAY,
    now: NOW,
  });

  it("carries the link, the readable Snapshot an AI can read back, and the pointer to /agents", async () => {
    const link = await linkFor(`${SITE}/`, snapshot);
    const msg = aiMessage({ link, snapshot, agents: `${SITE}/agents` });
    expect(msg).toContain(link);
    expect(msg).toContain(`${SITE}/agents`);
    const json = /```json\n([\s\S]*?)\n```/.exec(msg)![1]!;
    const back = readSnapshot(JSON.parse(json), OPTS);
    expect(back.ok && back.opened.board?.map((s) => s.id)).toEqual(["vibe", "a"]);
  });
});

describe("the page for AIs", () => {
  const doc = agentsDoc(`${SITE}/`);

  it("tells a chat app how to make a Room link with a greeting, with the paper colours", () => {
    expect(doc).toMatch(/make_room_link\(\{ room, greeting \}\)[\s\S]*butter, mint, sky, blush, lavender, peach[\s\S]*up to 6 more/);
    expect(doc).toMatch(/make_room_link[\s\S]*cozytopia\.app\/g\/happy-new-year-john-k7f2[\s\S]*Send the short one/);
  });

  it("documents every Primitive a System can hold, with its arguments in order", () => {
    for (const name of ["Today", "Deadline", "Breakdown", "FocusBlock", "Routine", "Reference", "Capture", "WeeklyReset", "Step", "Row"]) {
      expect(doc).toContain(`\`${name}(`);
    }
    expect(doc).toContain("`Today(must, ifTime, lowDay, payoff?, tomorrow?)`");
    expect(doc).toContain("`must` ([Step, …])");
  });

  it("tells an agent how to keep or add the one Jam sticky, and its example reads as a bare Jam", () => {
    const line = doc.split("\n").find((l) => l.includes('`"kind": "jam"`'))!;
    expect(line).toMatch(/Keep it as it came/);
    expect(line).toMatch(/at most one/);
    const example = /`(\{ "id": [^`]+\})`/.exec(line)![1]!;
    const r = readSnapshot({ v: 1, room: { scene: RECORDED_SCENES[0]!.id }, board: [JSON.parse(example)] }, OPTS);
    expect(r.ok && r.opened.board?.find((s) => s.kind === "jam")?.jam).toEqual({
      voice: "rhodes",
      pedal: false,
      wobble: false,
      octave: 0,
      level: 0.75,
    });
  });

  it("lists every quick scene id", () => {
    for (const s of RECORDED_SCENES) expect(doc).toContain(`\`${s.id}\``);
  });

  it("its example link opens as a plan", async () => {
    const link = /(https:\/\/cozytopia\.app\/#snapshot=%7B\S+)/.exec(doc)![1]!;
    const r = readSnapshot(await readFragment(new URL(link).hash), OPTS);
    expect(r).toMatchObject({ ok: true });
    if (!r.ok) return;
    expect(r.opened).toMatchObject({ fellBack: false, planDropped: false, room: { kind: "scene", id: RECORDED_SCENES[0]!.id } });
    expect(r.opened.system?.plan.map((p) => p.kind)).toEqual(["today", "deadline", "breakdown", "capture"]);
  });
});

describe("a Snapshot from before the Grooves", () => {
  // Its program draws a drum grid and names sounds the band no longer has; its hand settings too.
  const program = [
    'root = Room("Old room", scene, track, board, radio)',
    'scene = Scene("kachidoki-panoramic-nook", 2, [])',
    'track = Track("autumn-leaves", 70, [keys, bass, drums, lead], [], [beat])',
    'beat = Beat(2, [thump, snap], "brushes")',
    'thump = Hit("kick", [0, 10, 16, 26])',
    'snap = Hit("rim", [4, 12, 20, 28], [15, 31])',
    'keys = Player("keys", "felt")',
    'bass = Player("bass", "upright")',
    'drums = Player("drums")',
    'lead = Player("lead", "sax")',
    "board = Board([])",
    "radio = Radio([])",
  ].join("\n");
  const vibe = {
    beat: { bars: 1, rows: [{ voice: "kick", steps: [0, 8] }] },
    kit: "brushes",
    keysTone: "felt",
    leadVoice: "xylophone",
    bassSound: "upright",
    bpm: 72,
  };

  it("opens its room as written, the grid dropped and retired sounds mapped to the nearest", () => {
    const r = readSnapshot({ v: 1, room: { program, vibe } }, OPTS);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.opened.room).toEqual({ kind: "program", program });
    expect(r.opened.vibe).toEqual({ kit: "brushes", keysTone: "osiris", leadVoice: "vibes", bassSound: "sneakybass", bpm: 72 });
  });
});
