/**
 * The Planning session's state: where the pad is, the answers so far, and the
 * model's turn. It lives in sessionStorage, so a refresh doesn't lose it, and
 * is dropped once the plan is built.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { localDate } from "../board/countdown";
import { boardStore } from "../board/store";
import { streamTurn } from "./client";
import {
  answer as record,
  boardForPlanning,
  isDetailed,
  LEVEL_ROWS,
  messagesFor,
  modeFor,
  scoreLevel,
  shouldBuild,
  startSession,
  type Answer,
  type Energy,
  type LevelAnswer,
  type Mode,
  type SessionState,
} from "./session";
import { LEVELS, type Level } from "./system";
import { overlayPlan, readTurn, type Part } from "./turn";

const STORE_KEY = "cozytopia.planning.v1";
/** The last plan's level answers and chosen level, kept across sessions on this device. */
const LAST_KEY = "cozytopia.planning.last.v1";

export interface LastChoice {
  levelAnswers: LevelAnswer[];
  level: Level;
}

/** How the student answered and chose last time, if they've built a plan on this device. */
export function lastChoice(): LastChoice | null {
  try {
    const raw = localStorage.getItem(LAST_KEY);
    const r = raw ? (JSON.parse(raw) as Partial<LastChoice>) : null;
    if (!r || !LEVELS.includes(r.level as Level) || !Array.isArray(r.levelAnswers)) return null;
    const answers = r.levelAnswers
      .filter((a): a is LevelAnswer => ["yes", "sort of", "not really", "skip"].includes(a as string))
      .slice(0, LEVEL_ROWS.length);
    return answers.length === LEVEL_ROWS.length ? { levelAnswers: answers, level: r.level as Level } : null;
  } catch {
    return null;
  }
}

/** Remember this plan's answers and level for next time (the student's own choice, never moved by code). */
export function rememberChoice(c: LastChoice): void {
  try {
    localStorage.setItem(LAST_KEY, JSON.stringify(c));
  } catch {}
}

type Stage = "energy" | "level" | "model" | "choose" | "room";

export interface Saved {
  stage: Stage;
  energy: Energy | null;
  levelAnswers: (LevelAnswer | undefined)[];
  session: SessionState | null;
  /** The model's turn on the pad now (unanswered). */
  turn: string;
  plan: Part[];
  chosen: Level | null;
  /** The student's own switch, applied with the next answer. */
  pendingMode: Mode | null;
  /** Going back to a model question: the answer given before, to start from. */
  prefill: Answer | null;
  /** Revisiting energy or the level rows: where to go back to after. */
  resume: Stage | null;
  /** A low day, but the student turned the low-day start off. */
  roughOff: boolean;
  /** Energy was skipped (it counts as OK). */
  energySkipped: boolean;
  /** Going back to a model question kept everything after it here, to put back if nothing changes. */
  undoChange: { at: number; answer: Answer; session: SessionState; turn: string; plan: Part[]; stage: Stage } | null;
}

const fresh = (): Saved => ({
  stage: "energy",
  energy: null,
  levelAnswers: [],
  session: null,
  turn: "",
  plan: [],
  chosen: null,
  pendingMode: null,
  prefill: null,
  resume: null,
  roughOff: false,
  energySkipped: false,
  undoChange: null,
});

function load(): Saved {
  try {
    const raw = sessionStorage.getItem(STORE_KEY);
    if (raw) {
      const s = JSON.parse(raw) as Saved;
      if (s && typeof s.stage === "string") return { ...fresh(), ...s };
    }
  } catch {}
  return fresh();
}

const save = (s: Saved) => {
  try {
    sessionStorage.setItem(STORE_KEY, JSON.stringify(s));
  } catch {}
};

/** Drop the conversation (the plan is built, or the student starts over). */
export const forgetPlanning = () => {
  try {
    sessionStorage.removeItem(STORE_KEY);
  } catch {}
};

const timeZone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "local";
  } catch {
    return "local";
  }
};

export function usePlanningSession() {
  const [st, setSt] = useState<Saved>(fresh);
  const [loaded, setLoaded] = useState(false);
  // Read after mount: storage isn't there during server rendering.
  useEffect(() => {
    const t = setTimeout(() => {
      setSt(load());
      setLoaded(true);
    });
    return () => clearTimeout(t);
  }, []);
  useEffect(() => {
    if (loaded) save(st);
  }, [st, loaded]);

  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** A tapping student just wrote something detailed: offer typing the rest. */
  const [offerTyping, setOfferTyping] = useState(false);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);
  const today = useMemo(() => localDate(new Date()), []);

  const turn = useMemo(() => readTurn(st.turn, streaming), [st.turn, streaming]);
  const plan = useMemo(
    () => (streaming ? overlayPlan(st.plan, turn.plan) : turn.plan.length ? turn.plan : st.plan),
    [streaming, st.plan, turn.plan],
  );

  /** Ask the model for the next turn, from `session`. A turn that can't be read is asked again once. */
  const ask = useCallback(
    async (session: SessionState, forceBuild = false) => {
      abort.current?.abort();
      const ctrl = new AbortController();
      abort.current = ctrl;
      setError(null);
      setStreaming(true);
      setSt((s) => ({ ...s, stage: "model", session, turn: "" }));
      const messages = messagesFor(session, { today, timeZone: timeZone(), board: boardForPlanning(boardStore.getState().stickies) });
      try {
        let text = "";
        for (let attempt = 0; attempt < 2; attempt++) {
          text = await streamTurn(messages, ctrl.signal, (t) => setSt((s) => ({ ...s, turn: t })));
          if (!readTurn(text).problems.length || readTurn(text).next) break;
        }
        const read = readTurn(text);
        setSt((s) => ({
          ...s,
          turn: text,
          plan: read.plan.length ? read.plan : s.plan,
          stage: forceBuild || shouldBuild(session, read.next) ? "choose" : "model",
          // The level the student chose last time stands until they change it; else the score's.
          chosen: forceBuild || shouldBuild(session, read.next) ? (s.chosen ?? lastChoice()?.level ?? session.level) : s.chosen,
        }));
      } catch (e) {
        if ((e as Error).name === "AbortError") return;
        setError((e as Error).message || "Something went wrong.");
      } finally {
        if (abort.current === ctrl) {
          abort.current = null;
          setStreaming(false);
        }
      }
    },
    [today],
  );

  // A refresh mid-turn: ask for that turn again.
  useEffect(() => {
    if (loaded && st.stage === "model" && st.session && !st.turn && !abort.current) void ask(st.session);
  }, [loaded]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Put back everything after a question the student went back to (no model call). */
  const keepWhatIHad = () => {
    const u = st.undoChange;
    if (!u) return;
    setOfferTyping(false);
    setSt((x) => ({ ...x, session: u.session, turn: u.turn, plan: u.plan, stage: u.stage, prefill: null, undoChange: null }));
  };

  /** Answer the model's question on the pad. */
  const answerTurn = (a: Answer) => {
    if (!st.session || streaming) return;
    // The same answer as before: nothing after it needs asking again.
    const u = st.undoChange;
    if (u && st.session.exchanges.length === u.at && JSON.stringify(a) === JSON.stringify(u.answer)) return keepWhatIHad();
    if (u) setSt((x) => ({ ...x, undoChange: null }));
    const mode = a.kind === "buttons" ? "tap" : (st.pendingMode ?? undefined);
    if (a.kind === "chips" && a.typed && st.session.mode === "tap" && isDetailed(a.typed)) setOfferTyping(true);
    else setOfferTyping(false);
    setSt((s) => ({ ...s, pendingMode: null, prefill: null }));
    void ask(record(st.session, st.turn, a, mode), a.kind === "build-now");
  };

  /** Energy picked. Changed later on, it re-scores the session and keeps every answer. */
  const pickEnergy = (energy: Energy, skipped = false) => {
    const s = st.session;
    if (!s) return setSt((x) => ({ ...x, energy, energySkipped: skipped, stage: "level" }));
    const session: SessionState = { ...s, energy, mode: modeFor(s.level, energy), path: energy === "low" ? "short" : s.path };
    setSt((x) => ({ ...x, energy, energySkipped: skipped, session, stage: x.resume ?? "model", resume: null }));
  };

  /** The three level rows are done. Changed later on, the level is re-scored and every answer kept. */
  const submitLevels = (given?: readonly LevelAnswer[]) => {
    const answers = LEVEL_ROWS.map((_, i) => (given ?? st.levelAnswers)[i] ?? "skip");
    if (given) setSt((x) => ({ ...x, levelAnswers: [...given] }));
    const s = st.session;
    if (!s) return void ask(startSession(st.energy ?? "OK", answers));
    const level = scoreLevel(answers);
    const session: SessionState = { ...s, levelAnswers: answers, level, mode: modeFor(level, s.energy) };
    setSt((x) => ({ ...x, session, stage: x.resume ?? "model", resume: null }));
  };

  /**
   * Go back to an answered sticky. Energy and the level rows are re-scored in
   * place; a model question is asked again from there (what came after it is
   * dropped), starting from the answer given before.
   */
  const goBack = (id: string) => {
    if (id === "energy" || id === "level") {
      return setSt((s) => ({ ...s, stage: id, resume: s.stage === "energy" || s.stage === "level" ? s.resume : s.stage }));
    }
    const i = Number(id.replace("turn-", ""));
    const s = st.session;
    const e = s?.exchanges[i];
    if (!s || !e) return;
    abort.current?.abort();
    setStreaming(false);
    setError(null);
    setOfferTyping(false);
    const session = { ...s, exchanges: s.exchanges.slice(0, i) };
    const plan = readTurn(e.turn).plan;
    setSt((x) => ({
      ...x,
      stage: "model",
      session,
      turn: e.turn,
      plan: plan.length ? plan : x.plan,
      prefill: e.answer,
      resume: null,
      undoChange: { at: i, answer: e.answer, session: s, turn: x.turn, plan: x.plan, stage: x.stage },
    }));
  };

  const startOver = () => {
    abort.current?.abort();
    setStreaming(false);
    setError(null);
    forgetPlanning();
    setSt(fresh());
  };

  return {
    st,
    setSt,
    streaming,
    error,
    offerTyping,
    setOfferTyping,
    today,
    turn,
    plan,
    ask,
    answerTurn,
    keepWhatIHad,
    pickEnergy,
    submitLevels,
    goBack,
    startOver,
  };
}

export type PlanningSession = ReturnType<typeof usePlanningSession>;
