"use client";

/**
 * The back of the request slip: the room's settings by hand. Music, players,
 * ambience and the room's look drive the engine and the canvas live; what you
 * change here is remembered on the slip until you ask for a new room. Also
 * the Board's housekeeping (Tidy, Clear) and "Undo room change".
 */

import { useMemo, type ReactNode, type Ref } from "react";
import { KIT_CHOICES } from "@cozytopia/music/beat";
import { MAX_BOUNCE, SWING_STYLES, grooveFor } from "@cozytopia/music/groove";
import { STANDARDS } from "@cozytopia/music/standards";
import { getEngine } from "../audio";
import { fmtHour } from "../localWeather";
import { useBand } from "../RadioPanel";
import { useRoomStore } from "../store";
import { useVibe, vibeStore } from "../vibe";
import {
  BASS_SOUNDS,
  BED_NAMES,
  BULBS,
  KEYS_TONES,
  LAMP_ON,
  PART_NAMES,
  effectiveSettings,
  isEmptyHand,
  lampLabel,
  lampToggled,
  steamLevel,
  type HandSettings,
} from "../vibeSettings";
import { clearMyStickies, tidyBoard } from "./actions";
import { placementAvoid } from "./delivery";
import { undoRoomChange, useRequest } from "./request";
import { boardStore } from "./store";

const PART_LABEL = { keys: "Keys", bass: "Bass", drums: "Drums", lead: "Lead" } as const;
const BED_LABEL = { rain: "Rain", crackle: "Vinyl crackle", fireplace: "Fireplace", wind: "Wind" } as const;

const pct = (v: number) => `${Math.round(v * 100)}%`;
/** A 0–1 dial read as words at its ends and middle. */
const words = (low: string, mid: string, high: string) => (v: number) => (v < 0.2 ? low : v > 0.8 ? high : mid);
const focusWords = (v: number) => (v < 0.25 ? "lively" : v < 0.55 ? "easy" : v > 0.85 ? "deep focus" : "focused");
const KEYS_LABEL = { piano: "piano", osiris: "soft piano", rhodes: "electric piano", jrhodes: "Rhodes", pad: "warm pad" } as const;
const BASS_LABEL = { synth: "synth", electric: "electric", sneakybass: "double bass" } as const;
const KIT_LABEL = { auto: "auto", beat: "lo-fi kit", brushes: "brushes" } as const;
const SWING_STYLE_LABEL = { "16th": "16ths (head-nod)", "8th": "8ths (jazz)" } as const;

const set = (patch: HandSettings) => vibeStore.getState().setHand(patch);

function Row({ label, value, children }: { label: string; value?: string; children: ReactNode }) {
  return (
    <label className="back-row">
      <span className="back-label">
        <span>{label}</span>
        {value ? <span className="back-value">{value}</span> : null}
      </span>
      {children}
    </label>
  );
}

function Range(props: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  fmt: (v: number) => string;
  onChange: (v: number) => void;
}) {
  return (
    <Row label={props.label} value={props.fmt(props.value)}>
      <input
        type="range"
        className="back-range"
        min={props.min}
        max={props.max}
        step={props.step}
        value={props.value}
        aria-valuetext={props.fmt(props.value)}
        onChange={(e) => props.onChange(Number(e.target.value))}
      />
    </Row>
  );
}

function Toggle({
  on,
  onClick,
  children,
  label,
  plain,
}: {
  on: boolean;
  onClick: () => void;
  children: ReactNode;
  label?: string;
  plain?: boolean;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={label}
      onClick={onClick}
      className={plain ? "back-toggle back-plain" : "back-toggle"}
    >
      {children}
    </button>
  );
}

/** `doneRef` lets the slip hand focus to Done when you turn it over (the Fine-tune button you pressed is gone). */
export function SlipBack({ onDone, doneRef }: { onDone: () => void; doneRef?: Ref<HTMLButtonElement> }) {
  const program = useVibe((s) => s.program);
  const hand = useVibe((s) => s.hand);
  const v = useMemo(() => effectiveSettings(program, hand), [program, hand]);
  const marks = useRoomStore((s) => s.scene?.marks);
  const cups = useRoomStore((s) => s.scene?.props);
  const undoRoom = useRequest((r) => r.undoRoom);
  const building = useRequest((r) => r.status.kind === "building");
  const band = useBand();
  const bandPlaying = !!band && band.liveParts.length > 0;
  /** The song the radio is on (it moves on from the room's own song). */
  const song = bandPlaying ? band.standard.id : v.standard;

  return (
    <div className="slip-back" onKeyDown={(e) => e.key === "Escape" && (e.preventDefault(), onDone())}>
      <div className="back-top">
        <h2 className="slip-head m-0">Fine-tune the room</h2>
        <button ref={doneRef} type="button" onClick={onDone} className="back-done">
          Done
        </button>
      </div>
      <p className="back-intro">Changes play right away and stay until you ask for a new room.</p>

      <section aria-labelledby="back-board">
        <h3 id="back-board" className="back-h">
          The board
        </h3>
        <div className="back-inline">
          <button
            type="button"
            className="back-action"
            onClick={() => tidyBoard(boardStore, window.innerWidth, window.innerHeight, placementAvoid())}
          >
            Tidy the stickies
          </button>
          <button type="button" className="back-action" onClick={() => clearMyStickies(boardStore)}>
            Clear my stickies
          </button>
        </div>
        {undoRoom ? (
          <button type="button" data-undo className="back-action back-undo" disabled={building} onClick={undoRoomChange}>
            Undo room change: back to “{undoRoom.title}”
          </button>
        ) : null}
      </section>

      <section aria-labelledby="back-music">
        <h3 id="back-music" className="back-h">
          Music
        </h3>
        <Range
          label="Focus (how often things change)"
          value={v.focus}
          min={0}
          max={1}
          step={0.01}
          fmt={focusWords}
          onChange={(x) => set({ focus: x })}
        />
        <Row label="Song (its chords, never its tune)">
          <select
            className="back-select"
            value={song}
            onChange={(e) => {
              set({ standard: e.target.value });
              getEngine()?.cue(e.target.value);
            }}
          >
            {STANDARDS.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title} ({s.mood}, {s.feel})
              </option>
            ))}
          </select>
        </Row>
        <Range
          label="Tempo"
          value={v.bpm}
          min={56}
          max={100}
          step={1}
          fmt={(x) => `${Math.round(x)} bpm`}
          onChange={(x) => set({ bpm: x })}
        />
        <Range label="Warmth" value={v.warmth} min={0} max={1} step={0.01} fmt={pct} onChange={(x) => set({ warmth: x })} />
        <Range
          label="Busy-ness (how many notes each player plays)"
          value={v.density}
          min={0}
          max={1}
          step={0.01}
          fmt={pct}
          onChange={(x) => set({ density: x })}
        />
        <Range
          label="Colour (how rich the chords are)"
          value={v.colour}
          min={0}
          max={1}
          step={0.01}
          fmt={words("plain", "warm", "jazzy")}
          onChange={(x) => set({ colour: x })}
        />
      </section>

      <section aria-labelledby="back-band">
        <h3 id="back-band" className="back-h">
          How the band plays
        </h3>
        <Range
          label="Intensity"
          value={v.intensity}
          min={0}
          max={1}
          step={0.01}
          fmt={words("hushed", "easy", "cooking")}
          onChange={(x) => set({ intensity: x })}
        />
        <div className="back-inline">
          <Toggle
            plain
            on={v.steady}
            onClick={() => set({ steady: !v.steady })}
            label={v.steady ? "Intensity held steady" : "Intensity builds and settles through each song"}
          >
            Hold it steady
          </Toggle>
        </div>
        <Range
          label="Bounce (how the drums, keys and bass groove together)"
          value={v.bounce}
          min={0}
          max={MAX_BOUNCE}
          step={1}
          fmt={(x) => grooveFor(x).label}
          onChange={(x) => set({ bounce: x })}
        />
        <div className="back-inline" role="group" aria-label="The drum kit">
          <span className="back-label-text">Drum kit</span>
          {KIT_CHOICES.map((k) => (
            <Toggle key={k} plain on={v.kit === k} onClick={() => set({ kit: k })}>
              {KIT_LABEL[k]}
            </Toggle>
          ))}
        </div>
        <Range
          label="Swing"
          value={v.swing}
          min={0}
          max={1}
          step={0.01}
          fmt={words("straight", "swing", "lazy swing")}
          onChange={(x) => set({ swing: x })}
        />
        <div className="back-inline" role="group" aria-label="What swings">
          <span className="back-label-text">Swing on</span>
          {SWING_STYLES.map((st) => (
            <Toggle key={st} plain on={v.swingStyle === st} onClick={() => set({ swingStyle: st })}>
              {SWING_STYLE_LABEL[st]}
            </Toggle>
          ))}
        </div>
        <Range
          label="Laid back"
          value={v.laidBack}
          min={0}
          max={1}
          step={0.01}
          fmt={words("on the beat", "a little behind", "way behind")}
          onChange={(x) => set({ laidBack: x })}
        />
        <Range
          label="Lead: how much it plays"
          value={v.leadTalk}
          min={0}
          max={1}
          step={0.01}
          fmt={words("sparse", "in between", "chatty")}
          onChange={(x) => set({ leadTalk: x })}
        />
        <Range
          label="Lead: how far it strays"
          value={v.leadRoam}
          min={0}
          max={1}
          step={0.01}
          fmt={words("close to the tune", "drifting", "wandering")}
          onChange={(x) => set({ leadRoam: x })}
        />
        <Range
          label="Room sound"
          value={v.room}
          min={0}
          max={1}
          step={0.01}
          fmt={words("dry", "a little room", "roomy")}
          onChange={(x) => set({ room: x })}
        />
        <Range
          label="Tape wobble"
          value={v.wobble}
          min={0}
          max={1}
          step={0.01}
          fmt={words("none", "a little", "warped")}
          onChange={(x) => set({ wobble: x })}
        />
        <div className="back-inline" role="group" aria-label="The keys sound like">
          <span className="back-label-text">Keys sound</span>
          {KEYS_TONES.map((t) => (
            <Toggle key={t} plain on={v.keysTone === t} onClick={() => set({ keysTone: t })}>
              {KEYS_LABEL[t]}
            </Toggle>
          ))}
        </div>
        <div className="back-inline" role="group" aria-label="The bass sounds like">
          <span className="back-label-text">Bass sound</span>
          {BASS_SOUNDS.map((b) => (
            <Toggle key={b} plain on={v.bassSound === b} onClick={() => set({ bassSound: b })}>
              {BASS_LABEL[b]}
            </Toggle>
          ))}
        </div>
      </section>

      <section aria-labelledby="back-players">
        <h3 id="back-players" className="back-h">
          Mix
        </h3>
        <p className="back-intro">Who plays, Next song, Stay and the band&apos;s moments are on the Radio.</p>
        {PART_NAMES.map((p) => (
          <Range
            key={p}
            label={PART_LABEL[p]}
            value={v.mix[p]}
            min={0}
            max={1}
            step={0.01}
            fmt={pct}
            onChange={(x) => set({ mix: { [p]: x } })}
          />
        ))}
      </section>

      <section aria-labelledby="back-ambience">
        <h3 id="back-ambience" className="back-h">
          Ambience
        </h3>
        {BED_NAMES.map((b) => (
          <Range
            key={b}
            label={BED_LABEL[b]}
            value={v.beds[b]}
            min={0}
            max={1}
            step={0.01}
            fmt={pct}
            onChange={(x) => set({ beds: { [b]: x } })}
          />
        ))}
      </section>

      <section aria-labelledby="back-room">
        <h3 id="back-room" className="back-h">
          The room
        </h3>
        <Range label="Time of day" value={v.hour} min={0} max={23.95} step={0.05} fmt={fmtHour} onChange={(x) => set({ hour: x })} />
        <Range label="Rain" value={v.rain} min={0} max={1} step={0.01} fmt={pct} onChange={(x) => set({ rain: x })} />
        <Range label="Snow" value={v.snow} min={0} max={1} step={0.01} fmt={pct} onChange={(x) => set({ snow: x })} />
        <Range
          label="Wind"
          value={v.wind}
          min={-1}
          max={1}
          step={0.01}
          fmt={(x) => (x < -0.05 ? "blowing left" : x > 0.05 ? "blowing right" : "still")}
          onChange={(x) => set({ wind: x })}
        />
        {Object.entries(marks ?? {}).map(([name, mark]) => {
          const lamp = v.lamps[name] ?? { bulb: mark.bulb, level: 0 };
          const on = lamp.level > 0.01;
          return (
            <div key={name} className="back-lamp" role="group" aria-label={`The ${lampLabel(name)}`}>
              <div className="back-inline">
                <Toggle on={on} onClick={() => set(lampToggled(v, name, mark.bulb))} label={`${lampLabel(name)} ${on ? "on" : "off"}`}>
                  {lampLabel(name)}
                </Toggle>
                {BULBS.map((k) => (
                  <Toggle
                    key={k}
                    on={on && lamp.bulb === k}
                    onClick={() => set({ lamps: { [name]: { bulb: k, level: on ? lamp.level : LAMP_ON } } })}
                    label={`${lampLabel(name)}: ${k} bulb`}
                  >
                    {k}
                  </Toggle>
                ))}
              </div>
              {on ? (
                <Range
                  label={`${lampLabel(name)[0]!.toUpperCase()}${lampLabel(name).slice(1)} brightness`}
                  value={lamp.level}
                  min={0.05}
                  max={1}
                  step={0.01}
                  fmt={pct}
                  onChange={(x) => set({ lamps: { [name]: { bulb: lamp.bulb, level: x } } })}
                />
              ) : null}
            </div>
          );
        })}
        {Object.entries(cups ?? {})
          .filter(([, p]) => p.kind === "steam")
          .map(([name]) => (
            <Range
              key={name}
              label={`Steam from the ${name}`}
              value={steamLevel(v, name)}
              min={0}
              max={1}
              step={0.01}
              fmt={(x) => (x < 0.01 ? "none" : pct(x))}
              onChange={(x) => set({ steam: { [name]: x } })}
            />
          ))}
        {!isEmptyHand(hand) ? (
          <button type="button" className="back-link" onClick={() => vibeStore.getState().replaceHand({})}>
            Go back to the room&apos;s own settings
          </button>
        ) : null}
      </section>
    </div>
  );
}

export const BACK_CSS = `
.slip-back { padding: 0 2px 6px 0; max-height: calc(100dvh - 7rem); overflow-y: auto; overscroll-behavior: contain; }
/* Done stays in view however far down the settings scroll: the row sticks, on the card's own paper. */
.back-top {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  position: sticky; top: 0; z-index: 2; background: var(--color-paper);
  /* The paper reaches a few px above the row too, so nothing scrolling peeks over it. */
  box-shadow: 0 -8px 0 var(--color-paper), 0 6px 6px -6px rgba(42,47,69,.18);
}
.back-top .slip-head { margin: 0; }
.back-done {
  min-height: 44px; min-width: 44px; margin-right: -8px; padding: 0 8px; border: 0; border-radius: 4px;
  color: var(--color-ink-blue); background: transparent; font-size: 13px; font-weight: 600; cursor: pointer;
}
.back-done:hover { background: rgba(43,74,139,.08); }
.back-done:focus-visible, .back-toggle:focus-visible, .back-action:focus-visible, .back-link:focus-visible, .back-select:focus-visible { outline: 2px solid var(--color-ink-blue); outline-offset: 2px; }
.back-intro { margin: 4px 0 2px; font-size: 12px; line-height: 1.4; color: var(--color-ink-muted); }
.back-h { margin: 14px 0 4px; font-size: 13px; line-height: 18px; font-weight: 600; color: var(--color-ink); }
.back-row { display: flex; flex-direction: column; gap: 2px; margin: 6px 0; }
.back-label { display: flex; justify-content: space-between; gap: 8px; font-size: 13px; color: #3b3428; }
.back-label-text { font-size: 13px; color: #3b3428; }
.back-value { font-variant-numeric: tabular-nums; color: var(--color-ink-muted); }
.back-range { width: 100%; accent-color: var(--color-ink-blue); height: 24px; }
.back-select { width: 100%; min-height: 32px; border: 1px solid rgba(43,74,139,.4); border-radius: 4px; background: #fffdf6; color: var(--color-ink); font-size: 13px; padding: 2px 6px; }
.back-inline { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin: 6px 0; }
.back-toggle {
  min-height: 32px; padding: 0 10px; border-radius: 999px; border: 1px solid rgba(43,74,139,.45);
  background: transparent; color: var(--color-ink-blue); font-size: 13px; cursor: pointer; text-transform: capitalize;
}
.back-toggle[aria-pressed="true"] { background: var(--color-ink-blue); color: var(--color-paper); border-color: var(--color-ink-blue); }
.back-toggle.back-plain { text-transform: none; }
.back-lamp { margin: 8px 0; }
.back-action {
  min-height: 36px; padding: 0 12px; border-radius: 6px; border: 1px solid rgba(43,74,139,.45);
  background: #fffdf6; color: var(--color-ink-blue); font-size: 13px; font-weight: 600; cursor: pointer; text-align: left;
}
.back-action:hover:enabled, .back-toggle:hover { background: rgba(43,74,139,.08); }
.back-toggle[aria-pressed="true"]:hover { background: #24407a; }
.back-action:disabled { opacity: .55; cursor: default; }
.back-undo { display: block; width: 100%; margin-top: 8px; }
.back-link { margin-top: 8px; padding: 4px 0; background: none; border: 0; color: var(--color-ink-blue); font-size: 13px; text-decoration: underline; text-underline-offset: 3px; cursor: pointer; }
`;
