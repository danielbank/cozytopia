"use client";

/**
 * Cozytopia's OpenUI component library (provisional, first cut).
 *
 * A Room program has three parts the model writes top-down, in reading order:
 *   Scene  — a Still (bundled, or Painted from Scene words) + weather and lamps (drawn by the Room canvas)
 *   Track  — the music: a Standard's changes, its players and ambience Beds
 *   Board  — stickies the model posts (the Vibe sticky, study stickies)
 *
 * Components are thin adapters: they write the room store or patch the Track
 * engine as their statements arrive, so the room assembles while it streams.
 * The model picks parameters; it never writes notes or pixels.
 */

import { lazy, Suspense, useEffect, useMemo } from "react";
import { action, createLibrary, defineComponent, useTriggerAction, type ComponentRenderProps } from "@openuidev/react-lang";
import { z } from "zod/v4";
import { KIT_CHOICES, type KitChoice } from "@cozytopia/music/beat";
import { EXPRESSION_DEFAULTS } from "@cozytopia/music/expression";
import { DEFAULT_BOUNCE, DEFAULT_SWING_STYLE, GROOVES, MAX_BOUNCE, SWING_STYLES, isSwingStyle } from "@cozytopia/music/groove";
import { DEFAULT_BASS, DEFAULT_KEYS, bassSoundOf, keysToneOf, leadVoiceOf } from "@cozytopia/music/instruments";
import { STANDARDS } from "@cozytopia/music/standards";
import { fireMoment, useWrittenLive } from "./moments";
import { RadioPanel, SuggestionChip } from "./RadioPanel";
import { useRadio } from "./radio";
import { RoomCanvas } from "./RoomCanvas";

/**
 * A sticky's markdown (react-markdown and GFM), loaded when a sticky first
 * arrives rather than with the Lobby; until then its words show plain.
 */
const BoardMarkdown = lazy(() => import("./board/BoardMarkdown").then((m) => ({ default: m.BoardMarkdown })));
import { delivery, isDelivered, ledgerKey, useDelivery } from "./board/delivery";
import { localHour } from "./clock";
import { cleanEvents } from "./board/countdown";
import { DEFAULT_H, DEFAULT_W, MAX_SIZE, stickyLabel } from "./board/model";
import { STICKY_CSS } from "./Sticky";
import { PAPER_COLORS, paperStyle } from "./paper";
import { loadStill, sceneOf } from "./stills";
import { isStillId } from "./painted";
import type { Painted as PaintedSpec } from "./painting";
import { usePaintedStill } from "./usePaintedStill";
import { bulbOf } from "./throw";
import { useRoomStore } from "./store";
import { useVibe, vibeStore } from "./vibe";
import { DEFAULT_STEAM, effectiveSettings } from "./vibeSettings";
import { chipLabel } from "./chipLabel";

const STANDARD_IDS = STANDARDS.map((s) => s.id) as [string, ...string[]];

/**
 * While streaming, a reference to a statement that hasn't arrived yet comes
 * through as null. Slots accept null and skip it, so each child mounts the
 * moment its own statement completes, instead of a parent waiting for all of
 * its children (players join one by one; stickies land one by one).
 */
const present = <T,>(xs: readonly (T | null | undefined)[] | null | undefined): T[] => (xs ?? []).filter((x): x is T => x != null);

// --- Scene ------------------------------------------------------------------

const rainProps = z.object({
  intensity: z.number().min(0).max(1).describe("0 = none, 0.3 drizzle, 0.6 steady, 1 downpour"),
  wind: z.number().min(-1).max(1).optional().describe("Slant of the rain"),
});

function RainView({ props }: ComponentRenderProps<z.infer<typeof rainProps>>) {
  useEffect(() => {
    vibeStore.getState().setProgram({ rain: props.intensity, wind: props.wind ?? 0.2 });
    return () => vibeStore.getState().setProgram({ rain: 0 });
  }, [props.intensity, props.wind]);
  return null;
}

const Rain = defineComponent({
  name: "Rain",
  description: "Rain falling outside the window (only seen through the glass). intensity 0–1; wind −1 (left) to 1 (right).",
  props: rainProps,
  component: RainView,
});

const snowProps = z.object({
  intensity: z.number().min(0).max(1).describe("0 = none, 0.3 flurries, 0.7 heavy"),
});

function SnowView({ props }: ComponentRenderProps<z.infer<typeof snowProps>>) {
  useEffect(() => {
    vibeStore.getState().setProgram({ snow: props.intensity });
    return () => vibeStore.getState().setProgram({ snow: 0 });
  }, [props.intensity]);
  return null;
}

const Snow = defineComponent({
  name: "Snow",
  description: "Snow falling outside the window. intensity 0–1.",
  props: snowProps,
  component: SnowView,
});

const cloudsProps = z.object({
  cover: z.number().min(0).max(1).describe("How much of the sky is covered: 0.2 a few clouds, 0.5 partly cloudy, 0.9 overcast"),
});

function CloudsView({ props }: ComponentRenderProps<z.infer<typeof cloudsProps>>) {
  useEffect(() => {
    vibeStore.getState().setProgram({ cloud: props.cover });
    return () => vibeStore.getState().setProgram({ cloud: 0 });
  }, [props.cover]);
  return null;
}

const Clouds = defineComponent({
  name: "Clouds",
  description: "Cloud over the sky outside the window. cover 0–1 (0.9 is overcast). Rain and Snow already bring their own cloud.",
  props: cloudsProps,
  component: CloudsView,
});

const lampProps = z.object({
  name: z.string().describe('A lamp marked in the Still, e.g. "desk"'),
  // A string, not an enum, so an older program's "candle" still lights (as a flame).
  bulb: z.string().optional().describe('The Bulb: "warm", "cool" or "flame" (flickers). Default: the lamp\'s own'),
  level: z.number().min(0).max(1).optional().describe("Brightness, default 0.8"),
});

function LampView({ props }: ComponentRenderProps<z.infer<typeof lampProps>>) {
  // The Still's mark gives the lamp's own Bulb and its Throw; the room places it.
  const markBulb = useRoomStore((s) => s.scene?.marks[props.name]?.bulb);
  useEffect(() => {
    vibeStore
      .getState()
      .setProgram({ lamps: { [props.name]: { bulb: bulbOf(props.bulb) ?? markBulb ?? "warm", level: props.level ?? 0.8 } } });
    return () => vibeStore.getState().removeProgramLamp(props.name);
  }, [markBulb, props.name, props.bulb, props.level]);
  return null;
}

const Lamp = defineComponent({
  name: "Lamp",
  description:
    'Turns on a lamp marked in the Still, by name (e.g. "lamp", "sconce"). Its light falls the way the Still\'s lamp points; bulb sets its colour.',
  props: lampProps,
  component: LampView,
});

const steamProps = z.object({
  name: z.string().describe("A steaming prop marked in the room, by the name the room lists"),
  level: z.number().min(0).max(1).optional().describe("How much steam (0 stops it), default 0.7"),
});

function SteamView({ props }: ComponentRenderProps<z.infer<typeof steamProps>>) {
  useEffect(() => {
    // Mid-stream the name can be missing or half-typed; the Vibe drops a
    // level that isn't a number yet, and the room ignores names it doesn't mark.
    const name = props.name;
    if (typeof name !== "string" || !name) return;
    vibeStore.getState().setProgram({ steam: { [name]: props.level ?? DEFAULT_STEAM } });
    return () => vibeStore.getState().removeProgramSteam(name);
  }, [props.name, props.level]);
  return null;
}

const Steam = defineComponent({
  name: "Steam",
  description:
    "How much a cup marked in the room steams, by name. Marked cups steam by default; use this to change the level (0–1) or stop it (0).",
  props: steamProps,
  component: SteamView,
});

const paintedProps = z.object({
  words: z
    .string()
    .describe("The Scene words: a short description of the room to paint (the place, what's in it, the mood), not the whole request"),
  fallback: z.string().describe("The closest room id the rules list: shown while it paints, and if it can't be"),
  id: z.string().optional().describe("Written by the app once painted; never write one yourself"),
});

/** Nothing of its own on screen: the Scene shows it (see usePaintedStill). */
const Painted = defineComponent({
  name: "Painted",
  description:
    "A room painted for this request from Scene words, with the closest listed room as its fallback. The Scene's still refers to it.",
  props: paintedProps,
  component: () => null,
});

const sceneProps = z.object({
  still: z
    .union([z.string(), Painted.ref])
    .nullable()
    .describe("Which room: a Painted statement (a room painted from Scene words), or one of the room ids the rules list"),
  hour: z.number().min(0).max(24).describe("Time of day, e.g. 2 = 2am (deep night blue), 18 = golden hour"),
  overlays: z.array(z.union([Rain.ref, Snow.ref, Clouds.ref, Lamp.ref, Steam.ref]).nullable()).describe("Weather, lamps and steam"),
  timezone: z
    .string()
    .optional()
    .describe(
      'The place\'s IANA time zone (e.g. "Asia/Tokyo"), or "local" for the user\'s own clock. Given, the light follows that place\'s current time, live, and `hour` is only the first guess. Omit it when the user names a time: then `hour` is fixed.',
    ),
});

function SceneView({ props, renderNode }: ComponentRenderProps<z.infer<typeof sceneProps>>) {
  const setScene = useRoomStore((s) => s.setScene);
  const set = useRoomStore((s) => s.set);
  const bundled = typeof props.still === "string" ? props.still : null;
  useEffect(() => {
    if (bundled === null) return;
    setScene(sceneOf(loadStill(bundled)));
  }, [bundled, setScene]);
  useEffect(() => () => setScene(null), [setScene]);
  usePaintedStill(paintedOf(props.still));
  useEffect(() => {
    set({ grain: 0.3, vignette: 0.55 });
  }, [set]);
  // A time zone makes the clock live: the place's own time, updated every
  // half minute. Without one (or with an unknown one) the hour is fixed.
  useEffect(() => {
    const tz = props.timezone;
    const tick = () => vibeStore.getState().setProgram({ hour: (tz ? localHour(tz) : null) ?? props.hour });
    tick();
    if (!tz || localHour(tz) === null) return;
    const t = setInterval(tick, 30_000);
    return () => clearInterval(t);
  }, [props.hour, props.timezone]);
  return <>{renderNode(present(props.overlays))}</>;
}

/**
 * A Scene's Painted statement, once its words and fallback are written.
 *
 * Not gated on the node's `partial`: the parser sets it on every node of a pass
 * while any later line streams, and the Renderer keeps the Scene's first copy
 * (its comparison skips `partial`), so a finished Painted could stay "partial"
 * for good and the room never painted. The statement is whole by the time the
 * Scene sees it: a new room swaps in only once its Still is complete
 * (`sceneReady`), and a Patch merges only complete statements.
 */
export function paintedOf(still: unknown): PaintedSpec | null {
  if (!still || typeof still !== "object") return null;
  const n = still as { typeName?: string; props?: Record<string, unknown> };
  if (n.typeName !== "Painted" || !n.props) return null;
  const { words, fallback, id } = n.props;
  if (typeof words !== "string" || !words.trim() || typeof fallback !== "string") return null;
  return { words: words.trim(), fallback, id: isStillId(id) ? id : null };
}

const Scene = defineComponent({
  name: "Scene",
  description:
    "The room's look: a Still (no weather in it: a Painted one, or a bundled room), the hour of day (0–24, drives the light), its weather and lamps, and optionally the place's time zone for a live clock. " +
    "Weather is only ever drawn through the Still's window glass.",
  props: sceneProps,
  component: SceneView,
});

// --- Track ------------------------------------------------------------------

const playerProps = z.object({
  part: z.enum(["keys", "bass", "drums", "lead"]),
  // A plain string, so a room written before a sound was retired still reads; retired names map to the nearest sound.
  voice: z
    .string()
    .optional()
    .describe(
      "lead: flute, vibes or harp. keys: piano (acoustic upright piano, the default), osiris (soft, hushed una-corda piano), rhodes (warm electric piano), jrhodes (sampled Rhodes, bell-like) or pad (warm synth pad). " +
        "bass: synth (round synth bass, the default), electric (warm flatwound electric bass) or sneakybass (quiet plucked double bass). " +
        "drums: brushes or beat (the lo-fi kit); leave it out to let the band pick",
    ),
  chatty: z.number().min(0).max(1).optional().describe("Only for the lead: 0 sparse (few notes, lots of space) … 1 chatty; default 0.5"),
  wandering: z.number().min(0).max(1).optional().describe("Only for the lead: 0 close to the tune … 1 wandering far from it; default 0.3"),
});

/** A Player's voice as a setting: the part's sound (retired names mapped to the nearest), or the drums' kit. Unknown voices set nothing. */
export function playerVoice(part: string, v: string | undefined) {
  if (part === "lead") return leadVoiceOf(v) ? { leadVoice: leadVoiceOf(v)! } : {};
  if (part === "keys") return keysToneOf(v) ? { keysTone: keysToneOf(v)! } : {};
  if (part === "bass") return bassSoundOf(v) ? { bassSound: bassSoundOf(v)! } : {};
  if (part === "drums" && KIT_CHOICES.includes(v as KitChoice)) return { kit: v as KitChoice };
  return {};
}

/**
 * What a Player puts back when its statement goes away: the keys' and bass's
 * sound and the lead's style go back to the defaults; the drums' kit only if
 * this Player named it (a retired Beat may have, and keeps it).
 */
export function playerReset(part: string, v: string | undefined) {
  if (part === "keys") return { keysTone: DEFAULT_KEYS };
  if (part === "bass") return { bassSound: DEFAULT_BASS };
  if (part === "drums") return "kit" in playerVoice(part, v) ? { kit: "auto" as const } : {};
  return { leadTalk: EXPRESSION_DEFAULTS.leadTalk, leadRoam: EXPRESSION_DEFAULTS.leadRoam };
}

function PlayerView({ props }: ComponentRenderProps<z.infer<typeof playerProps>>) {
  useEffect(() => {
    const voice = playerVoice(props.part, props.voice);
    const style =
      props.part === "lead"
        ? { leadTalk: props.chatty ?? EXPRESSION_DEFAULTS.leadTalk, leadRoam: props.wandering ?? EXPRESSION_DEFAULTS.leadRoam }
        : {};
    vibeStore.getState().setProgram({ parts: { [props.part]: true }, ...voice, ...style });
    const reset = playerReset(props.part, props.voice);
    return () => vibeStore.getState().setProgram({ parts: { [props.part]: false }, ...reset });
  }, [props.part, props.voice, props.chatty, props.wandering]);
  return null;
}

const Player = defineComponent({
  name: "Player",
  description:
    "One Instrument in the Track's lineup: keys, bass, drums, or lead (the melody). It joins on the next bar line. " +
    "A lead needs a voice: flute, vibes or harp, and may say how it plays: chatty 0–1 (sparse … chatty) and wandering 0–1 (close to the tune … wandering). " +
    "Keys may name their sound: piano, osiris, rhodes, jrhodes or pad. The bass may name its sound: synth, electric or sneakybass. The drums may name their kit: brushes or beat. Keep the lineup to two, three or four players.",
  props: playerProps,
  component: PlayerView,
});

const bedProps = z.object({
  name: z.enum(["rain", "crackle", "fireplace", "wind"]),
  level: z.number().min(0).max(1),
});

function BedView({ props }: ComponentRenderProps<z.infer<typeof bedProps>>) {
  useEffect(() => {
    vibeStore.getState().setProgram({ beds: { [props.name]: props.level } });
    return () => vibeStore.getState().setProgram({ beds: { [props.name]: 0 } });
  }, [props.name, props.level]);
  return null;
}

const Bed = defineComponent({
  name: "Bed",
  description: "A recorded ambience loop under the music: rain, crackle (vinyl), fireplace or wind. level 0–1.",
  props: bedProps,
  component: BedView,
});

// The band's style: each statement sets part of how the band plays, and puts
// it back to the default when it goes away.

const feelProps = z.object({
  swing: z.number().min(0).max(1).describe("0 near-straight … 1 lazy swing; 0.6 is the usual lo-fi lilt"),
  laidBack: z.number().min(0).max(1).optional().describe("0 on the beat … 1 the players sitting a little behind the drums; default 0.2"),
  bounce: z
    .number()
    .min(0)
    .max(MAX_BOUNCE)
    .optional()
    .describe(
      `How syncopated the drums, keys and bass are together, a whole number: ${GROOVES.map((g) => `${g.bounce} ${g.label}`).join(", ")}; default ${DEFAULT_BOUNCE}`,
    ),
  swingStyle: z
    .enum(SWING_STYLES as unknown as [string, ...string[]])
    .optional()
    .describe(`"16th" (the lo-fi head-nod: only the sixteenths swing, the default) or "8th" (jazz swing: the offbeat eighths swing)`),
});

function FeelView({ props }: ComponentRenderProps<z.infer<typeof feelProps>>) {
  useEffect(() => {
    vibeStore.getState().setProgram({
      swing: props.swing,
      laidBack: props.laidBack ?? EXPRESSION_DEFAULTS.laidBack,
      bounce: props.bounce ?? DEFAULT_BOUNCE,
      swingStyle: isSwingStyle(props.swingStyle) ? props.swingStyle : DEFAULT_SWING_STYLE,
    });
    return () =>
      vibeStore.getState().setProgram({
        swing: EXPRESSION_DEFAULTS.swing,
        laidBack: EXPRESSION_DEFAULTS.laidBack,
        bounce: DEFAULT_BOUNCE,
        swingStyle: DEFAULT_SWING_STYLE,
      });
  }, [props.swing, props.laidBack, props.bounce, props.swingStyle]);
  return null;
}

const Feel = defineComponent({
  name: "Feel",
  description:
    "The band's feel: swing 0 (near-straight) to 1 (lazy swing), laidBack 0–1 (playing behind the beat), bounce 0–5 (the Groove the drums, keys and bass play together, straight-ahead … bouncy) and the swing style. Bossa novas always play straight.",
  props: feelProps,
  component: FeelView,
});

const intensityProps = z.object({
  level: z
    .number()
    .min(0)
    .max(1)
    .describe("0 hushed (brushes, shells, long bass notes) … 0.5 easy … 1 cooking (sticks, full chords, walking bass)"),
  steady: z
    .boolean()
    .optional()
    .describe("true holds it flat; by default the band starts soft, builds to a peak and settles through each song"),
});

function IntensityView({ props }: ComponentRenderProps<z.infer<typeof intensityProps>>) {
  useEffect(() => {
    vibeStore.getState().setProgram({ intensity: props.level, steady: props.steady ?? EXPRESSION_DEFAULTS.steady });
    return () => vibeStore.getState().setProgram({ intensity: EXPRESSION_DEFAULTS.intensity, steady: EXPRESSION_DEFAULTS.steady });
  }, [props.level, props.steady]);
  return null;
}

const Intensity = defineComponent({
  name: "Intensity",
  description:
    "How hard the band plays, 0 hushed … 1 cooking. Through each song it builds and settles around this; steady = true holds it flat.",
  props: intensityProps,
  component: IntensityView,
});

const focusProps = z.object({
  level: z
    .number()
    .min(0)
    .max(1)
    .describe(
      "0 lively (fills, runs and fresh chords all the time) … 0.7 the default, focused … 1 deep focus (the band barely changes things up)",
    ),
});

function FocusView({ props }: ComponentRenderProps<z.infer<typeof focusProps>>) {
  useEffect(() => {
    vibeStore.getState().setProgram({ focus: props.level });
    return () => vibeStore.getState().setProgram({ focus: EXPRESSION_DEFAULTS.focus });
  }, [props.level]);
  return null;
}

const Focus = defineComponent({
  name: "Focus",
  description:
    "How often the band does something new (drum fills, the lead coming in and out, fresh chords), 0 lively … 1 deep focus; default 0.7.",
  props: focusProps,
  component: FocusView,
});

const roomSoundProps = z.object({
  space: z.number().min(0).max(1).describe("0 dry and close … 1 roomy (more reverb); default 0.5"),
  wobble: z.number().min(0).max(1).optional().describe("Tape wobble 0–1, the warped old-cassette sound; default 0.3"),
});

function RoomSoundView({ props }: ComponentRenderProps<z.infer<typeof roomSoundProps>>) {
  useEffect(() => {
    vibeStore.getState().setProgram({ room: props.space, wobble: props.wobble ?? EXPRESSION_DEFAULTS.wobble });
    return () => vibeStore.getState().setProgram({ room: EXPRESSION_DEFAULTS.room, wobble: EXPRESSION_DEFAULTS.wobble });
  }, [props.space, props.wobble]);
  return null;
}

const RoomSound = defineComponent({
  name: "RoomSound",
  description: "The sound of the room the band plays in: space 0 (dry) … 1 (roomy), and tape wobble 0–1.",
  props: roomSoundProps,
  component: RoomSoundView,
});

// Retired: the hand-drawn drum grid. Rooms written before the Grooves can
// still carry a Beat and its Hit rows; they read, and only the kit is kept.

const Hit = defineComponent({
  name: "Hit",
  description: "Retired: don't write it. Rooms from before the band's Grooves carry it inside an old Beat; it plays nothing.",
  props: z.object({ voice: z.string(), steps: z.array(z.number()), ghosts: z.array(z.number()).optional() }),
  component: () => null,
});

const beatProps = z.object({
  bars: z.number(),
  hits: z.array(z.nullable(Hit.ref)),
  kit: z.string().optional(),
});

function BeatView({ props }: ComponentRenderProps<z.infer<typeof beatProps>>) {
  const kit = KIT_CHOICES.includes(props.kit as KitChoice) ? (props.kit as KitChoice) : null;
  useEffect(() => {
    if (!kit) return;
    vibeStore.getState().setProgram({ kit });
    return () => vibeStore.getState().setProgram({ kit: "auto" });
  }, [kit]);
  return null;
}

const Beat = defineComponent({
  name: "Beat",
  description:
    "Retired: don't write it. Rooms from before the band's Grooves carry it; only its kit is kept. Name the kit on the drums Player instead.",
  props: beatProps,
  component: BeatView,
});

const momentProps = z.object({
  kind: z
    .enum(["solo", "keys-only", "end"])
    .describe(
      "solo: the lead (or the keys) stretches out over the next B section; keys-only: the others rest for a while; end: end this song gently and move on",
    ),
});

/** Fires once, when the request streaming in wrote it; then it's history. */
function MomentView({ props, statementId }: ComponentRenderProps<z.infer<typeof momentProps>>) {
  const token = useWrittenLive(statementId);
  const kind = props.kind;
  useEffect(() => {
    if (token && statementId && (kind === "solo" || kind === "keys-only" || kind === "end")) fireMoment(token, statementId, kind);
  }, [token, statementId, kind]);
  return null;
}

const Moment = defineComponent({
  name: "Moment",
  description: "A one-off band moment, played once when you write it: solo, keys-only or end. The band goes back to normal on its own.",
  props: momentProps,
  component: MomentView,
});

const trackProps = z.object({
  standard: z.enum(STANDARD_IDS).describe("Which Standard's changes to play"),
  bpm: z.number().min(56).max(100).describe("Tempo"),
  players: z.array(z.nullable(Player.ref)).describe("The lineup, in the order they should join"),
  beds: z.array(z.nullable(Bed.ref)).optional().describe("Ambience loops"),
  band: z
    .array(z.union([Beat.ref, Feel.ref, Intensity.ref, Focus.ref, RoomSound.ref, Moment.ref]).nullable())
    .optional()
    .describe("How the band plays: any of Feel, Intensity, Focus, RoomSound (omit for the defaults), plus a Moment when asked for one"),
});

function TrackView({ props, renderNode }: ComponentRenderProps<z.infer<typeof trackProps>>) {
  useEffect(() => {
    const s = STANDARDS.find((x) => x.id === props.standard);
    if (s) vibeStore.getState().setProgram({ standard: s.id, bpm: props.bpm });
  }, [props.standard, props.bpm]);
  return (
    <>
      {renderNode(present(props.players))}
      {renderNode(present(props.beds))}
      {renderNode(present(props.band))}
    </>
  );
}

const Track = defineComponent({
  name: "Track",
  description:
    "The music: lo-fi jazz on the chord changes of a jazz Standard, at a tempo, with its players and ambience Beds. " +
    "Most rooms sit around 80–88 bpm; night and rain suit slower tempos (70–80) and minor Standards.",
  props: trackProps,
  component: TrackView,
});

// --- Board ------------------------------------------------------------------
//
// Stickies (and Timers and Removes) are *deliveries*: while a statement streams, its component shows a
// preview at a spot the Board reserves; once complete, it is copied into the
// Board store (rendered by the app's <Board>), and the preview steps aside.
// The model never positions stickies.

const stickyProps = z.object({
  text: z.string().describe("Markdown"),
  color: z.enum(PAPER_COLORS).optional(),
  replaces: z
    .string()
    .optional()
    .describe("Id of a sticky already on the board to rewrite in place (its text and color); omit to post a new one"),
});

function StickyDeliveryView({ props, statementId }: ComponentRenderProps<z.infer<typeof stickyProps>>) {
  const generation = useDelivery((s) => s.generation?.id ?? null);
  const done = useDelivery((s) =>
    statementId ? isDelivered(s, statementId, { text: props.text, color: props.color, replaces: props.replaces }) : true,
  );
  const complete = useDelivery((s) => (statementId ? s.complete.has(statementId) : false));
  const spot = useDelivery((s) => (statementId && s.generation ? (s.reservations[ledgerKey(s.generation.id, statementId)] ?? null) : null));

  // A new sticky holds its spot while it streams; an edit (`replaces`) doesn't need one.
  useEffect(() => {
    if (statementId && generation && !done && !props.replaces) delivery.reserve(statementId);
  }, [statementId, generation, done, props.replaces]);

  useEffect(() => {
    if (statementId && complete && !done) {
      delivery.deliverSticky(statementId, { text: props.text, color: props.color, replaces: props.replaces });
    }
  }, [statementId, complete, done, props.text, props.color, props.replaces]);

  if (done || !spot || props.replaces) return null;
  return (
    <div
      className="sticky-arrive pointer-events-none absolute"
      style={{
        left: `${spot.x}%`,
        top: `${spot.y}%`,
        width: DEFAULT_W,
        minHeight: DEFAULT_H,
        maxHeight: MAX_SIZE,
        transform: `rotate(${spot.rotation}deg)`,
      }}
      aria-hidden
    >
      <div
        className="sticky-paper relative flex flex-col overflow-hidden px-4 pb-4 pt-5"
        style={{ ...paperStyle(PAPER_COLORS.includes(props.color as never) ? props.color! : "butter"), minHeight: DEFAULT_H }}
      >
        <span className="sticky-kind">{stickyLabel({ kind: "study", origin: "model" })}</span>
        <Suspense fallback={<div className="sticky-md whitespace-pre-wrap text-[13px] leading-snug">{props.text ?? ""}</div>}>
          <BoardMarkdown text={props.text ?? ""} onToggle={() => {}} />
        </Suspense>
      </div>
    </div>
  );
}

const Sticky = defineComponent({
  name: "Sticky",
  description:
    "A paper sticky note the model posts to the Board, in markdown (task lists, tables, code are fine). " +
    "Write math and chemistry as LaTeX between double dollars, e.g. `$$\\int_0^1 x^2\\,dx = \\tfrac13$$` or `$$\\ce{2H2 + O2 -> 2H2O}$$`. " +
    "Inline math uses double dollars too (`where $$a$$ is the first term`): a single `$` is plain text, so `$x$` shows the dollar signs. " +
    "The Board places it; once posted, the user owns it. To rewrite a sticky already on the board, pass its id as `replaces`.",
  props: stickyProps,
  component: StickyDeliveryView,
});

const timerProps = z.object({
  minutes: z.number().min(1).max(180).describe("Length in minutes, e.g. 25 for a study block, 5 for a break"),
  label: z.string().optional().describe('A short label, e.g. "Focus block" or "Tea"'),
});

/** A Timer lands whole once its statement is complete (widgets don't type in). */
function TimerDeliveryView({ props, statementId }: ComponentRenderProps<z.infer<typeof timerProps>>) {
  const done = useDelivery((s) => (statementId ? isDelivered(s, statementId, { minutes: props.minutes, label: props.label }) : true));
  const complete = useDelivery((s) => (statementId ? s.complete.has(statementId) : false));
  useEffect(() => {
    if (statementId && complete && !done) delivery.deliverTimer(statementId, { minutes: props.minutes, label: props.label });
  }, [statementId, complete, done, props.minutes, props.label]);
  return null;
}

const Timer = defineComponent({
  name: "Timer",
  description:
    "A countdown timer sticky the model posts to the Board (it starts stopped; the user presses Start). " +
    "Use it when the user asks for a timer, a study block, a pomodoro or a break.",
  props: timerProps,
  component: TimerDeliveryView,
});

const eventProps = z.object({
  label: z.string().describe('What\'s happening, e.g. "Bio exam" or "Essay due"'),
  date: z.string().describe('Its date as YYYY-MM-DD, e.g. "2026-12-19"'),
});

const Event = defineComponent({
  name: "Event",
  description: "One dated event in a Countdown: a short label and a YYYY-MM-DD date.",
  props: eventProps,
  // The Countdown reads its events; an Event draws nothing.
  component: () => null,
});

const countdownProps = z.object({
  title: z.string().describe('A short title, e.g. "Finals", or "" for none'),
  events: z.array(z.nullable(Event.ref)).describe("The dated events it counts down to (1–8)"),
  replaces: z.string().optional().describe("Id of the user's countdown this rewrites (from the board summary)"),
});

type ChildNode = { props?: Record<string, unknown>; statementId?: string; partial?: boolean };

/**
 * A Countdown lands whole once its statement and every Event in it have
 * finished streaming (widgets don't type in).
 */
function CountdownDeliveryView({ props, statementId }: ComponentRenderProps<z.infer<typeof countdownProps>>) {
  const nodes = present(props.events as unknown as (ChildNode | null)[]);
  const events = nodes.map((n) => ({ label: String(n.props?.label ?? ""), date: String(n.props?.date ?? "") }));
  const childIds = nodes.map((n) => n.statementId ?? "");
  const ready = useDelivery(
    (s) =>
      !!statementId && s.complete.has(statementId) && nodes.every((n, i) => !n.partial && (!childIds[i] || s.complete.has(childIds[i]!))),
  );
  const sig = JSON.stringify({ title: props.title, events, replaces: props.replaces });
  const done = useDelivery((s) =>
    statementId
      ? isDelivered(s, statementId, { title: (props.title ?? "").trim(), events: cleanEvents(events), replaces: props.replaces })
      : true,
  );
  useEffect(() => {
    if (!statementId || !ready || done) return;
    const d = JSON.parse(sig) as { title?: string; events: { label: string; date: string }[]; replaces?: string };
    delivery.deliverCountdown(statementId, d);
  }, [statementId, ready, done, sig]);
  return null;
}

const Countdown = defineComponent({
  name: "Countdown",
  description:
    "A countdown sticky the model posts to the Board: whole days until one or more dated events (exams, deadlines). " +
    "Use it when the user mentions an upcoming exam, test or deadline with a date. To add a date to one already on the board, pass its id as `replaces`.",
  props: countdownProps,
  component: CountdownDeliveryView,
});

const removeProps = z.object({
  ids: z.array(z.string()).describe("Ids of study stickies on the board to delete"),
});

function RemoveDeliveryView({ props, statementId }: ComponentRenderProps<z.infer<typeof removeProps>>) {
  const done = useDelivery((s) => (statementId ? isDelivered(s, statementId, { ids: [...(props.ids ?? [])] }) : true));
  const complete = useDelivery((s) => (statementId ? s.complete.has(statementId) : false));
  useEffect(() => {
    if (statementId && complete && !done) delivery.deliverRemove(statementId, props.ids ?? []);
  }, [statementId, complete, done, props.ids]);
  return null;
}

const Remove = defineComponent({
  name: "Remove",
  description:
    "Deletes study stickies from the user's board by id (the user can Undo). Only when the user explicitly asks to remove or clear stickies; " +
    '"clear the board" means every study sticky id. Never the Vibe sticky.',
  props: removeProps,
  component: RemoveDeliveryView,
});

const Board = defineComponent({
  name: "Board",
  description:
    "What this answer does to the user's Board: new or rewritten Stickies, any Timers or Countdowns, and any Remove. The Board places stickies; it only ever adds unless told to Remove.",
  props: z.object({
    stickies: z.array(z.union([Sticky.ref, Timer.ref, Countdown.ref, Remove.ref]).nullable()),
  }),
  component: ({ props, renderNode }) => <div className="pointer-events-none absolute inset-0">{renderNode(present(props.stickies))}</div>,
});

// --- Room (root) ------------------------------------------------------------

// --- Radio ------------------------------------------------------------------

const suggestProps = z.object({
  label: z.string().describe('A short chip label, a few words, e.g. "rain gets heavier"'),
  action: action().describe('@ToAssistant("the request to send"), e.g. @ToAssistant("Make the rain heavier")'),
});

function SuggestView({ props, statementId }: ComponentRenderProps<z.infer<typeof suggestProps>>) {
  const trigger = useTriggerAction();
  const hand = useVibe((s) => s.hand);
  const program = useVibe((s) => s.program);
  const lead = useMemo(() => {
    const v = effectiveSettings(program, hand);
    return v.parts.lead ? v.leadVoice : null;
  }, [program, hand]);
  const label = props.label ? chipLabel(props.label, lead) : null;
  if (!label) return null;
  return <SuggestionChip label={label} statement={statementId} onPick={() => void trigger(label, undefined, props.action)} />;
}

const Suggest = defineComponent({
  name: "Suggest",
  description: 'A suggestion chip on the Radio: a short label, and @ToAssistant("…") with the request it sends when tapped.',
  props: suggestProps,
  component: SuggestView,
});

const radioProps = z.object({
  suggestions: z.array(z.nullable(Suggest.ref)).describe("2–3 suggestions that change something you can hear or see in this room"),
});

function RadioView({ props, renderNode }: ComponentRenderProps<z.infer<typeof radioProps>>) {
  useEffect(() => {
    useRadio.getState().add(1);
    return () => useRadio.getState().add(-1);
  }, []);
  return <RadioPanel>{renderNode(present(props.suggestions))}</RadioPanel>;
}

const Radio = defineComponent({
  name: "Radio",
  description: "The room's radio: shows what the band plays, with 2–3 suggestion chips the user can tap.",
  props: radioProps,
  component: RadioView,
});

const Room = defineComponent({
  name: "Room",
  description: "The whole study room. Always the root: a title, then its Scene, Track, Board and Radio.",
  props: z.object({
    title: z.string().describe("A short name for the room"),
    scene: z.nullable(Scene.ref),
    // Optional, so the room mounts as soon as its Scene is written instead of
    // waiting for the Board's statement further down.
    track: z.nullable(Track.ref).optional(),
    board: z.nullable(Board.ref).optional(),
    radio: z.nullable(Radio.ref).optional(),
  }),
  component: ({ props, renderNode }) => (
    <div className="fixed inset-0 overflow-hidden">
      <style>{STICKY_CSS}</style>
      <RoomCanvas />
      {props.scene ? renderNode(props.scene) : null}
      {props.track ? renderNode(props.track) : null}
      {props.board ? renderNode(props.board) : null}
      {props.radio ? renderNode(props.radio) : null}
    </div>
  ),
});

export const roomLibrary = createLibrary({
  components: [
    Room,
    Scene,
    Painted,
    Rain,
    Snow,
    Clouds,
    Lamp,
    Steam,
    Track,
    Player,
    Bed,
    Beat,
    Hit,
    Feel,
    Intensity,
    Focus,
    RoomSound,
    Moment,
    Board,
    Sticky,
    Timer,
    Countdown,
    Event,
    Remove,
    Radio,
    Suggest,
  ],
  root: "Room",
});
