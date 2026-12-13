import { describe, expect, it } from "vitest";
import { RECORDED_SCENES } from "@/room/scenes";
import { makeSticky, makeVibe } from "@/room/board/model";
import { agentsDoc } from "./agentsDoc";
import { aiMessage, friendMessage } from "./message";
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

  it("a friend gets the room's name and a link, nothing else", () => {
    expect(friendMessage({ link: `${SITE}/#s=x`, title: "Books by the Podil window" })).toBe(
      `Come study with me in Cozytopia: Books by the Podil window\n${SITE}/#s=x`,
    );
  });
});

describe("the page for AIs", () => {
  const doc = agentsDoc(`${SITE}/`);

  it("documents every Primitive a System can hold, with its arguments in order", () => {
    for (const name of ["Today", "Deadline", "Breakdown", "FocusBlock", "Routine", "Reference", "Capture", "WeeklyReset", "Step", "Row"]) {
      expect(doc).toContain(`\`${name}(`);
    }
    expect(doc).toContain("`Today(must, ifTime, lowDay, payoff?, tomorrow?)`");
    expect(doc).toContain("`must` ([Step, …])");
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
