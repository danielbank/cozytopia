/**
 * The words that turn a student's scene into a plate: the brief (a small
 * model expands the student's words into a JSON brief) and the plate's house
 * rules (the fixed text around the brief that FLUX paints from).
 *
 * The house rules keep a plate markable: framed glass with nothing in front
 * of it, an unlit lamp, an empty cup (steam is drawn later), and the cup and
 * lamp near the middle so an upright phone can show both.
 */

export const BRIEF_MODEL = "anthropic/claude-haiku-5.5";

export interface Brief {
  name: string;
  room: string;
  view: string;
  lamp: string;
  details: string | string[];
  /** The creature the student asked for, where it is; null when they didn't ask for one. */
  animal?: string | null;
  stars: number;
  mood: string | null;
}

/** What the brief step answers instead of a brief when the words aren't for a teen. */
export interface Refusal {
  refused: true;
}

export const isRefusal = (b: Brief | Refusal): b is Refusal => (b as Refusal).refused === true;

export const briefPrompt = (words: string) => `A student (aged 13 to 17) asked for a cosy room: "${words}".
First, if the words ask for something unsuitable for a 13-17 year old (sexual content, gore or graphic violence, self-harm, hate, drugs, or a real person named by name, such as a celebrity), answer only {"refused": true} and nothing else. Ordinary cosy, spooky-cosy and fantasy rooms, real places, and the student's own family or pets ("my grandma's kitchen") are fine.

Otherwise, write the brief for an illustrator painting it as a neutral base plate. Weather, time of day and lamp light are added later by code, so leave any weather or time words out of the plate (if the student says rain or night, the plate is still flat overcast daylight; you may keep them as "mood").

Code will later find the window glass, the lamp and the cup in the painting, so the brief keeps them easy to find:
- Windows are upright, in a wall, with a few large panes in plain frames, and nothing stands in front of the glass or on the sill: plants, cups, lamps and furniture stay beside the window or in the room.
- The cup and the lamp are together near the middle of the picture, on one table, desk or ledge, with a plain window just beside them.
- But what the student named comes first. If they named a kind of window or glass, or something at the window (a skylight, stained glass, a glass roof or greenhouse, huge grid windows, a shop window, plants on the sill), paint it as they asked, and add one plain upright window with a few large clear panes beside the cup and lamp as well.

Answer only JSON:
{"name": "short room name",
 "room": "the room and vantage, one sentence, including the window(s) and where they are",
 "view": "what is seen through the window, with open sky in the upper part of the glass (if the place truly has no sky, e.g. underwater, say so)",
 "lamp": "one unlit lamp that fits the room (desk, floor, pendant, sconce or a candle lantern), and where it stands",
 "details": "3-5 cosy lived-in details, starting with a hot drink in a fitting cup or mug beside the lamp (never say steaming: steam is drawn later)",
 "animal": null, unless the student's own words name an animal; then that animal and where it rests (away from the window and the cup). Never add one they didn't name,
 "stars": 0.0-1.0 how many stars a clear night would show there,
 "mood": "rain/snow/night etc. the student asked for, or null"}`;

const clause = (x: unknown) =>
  String(Array.isArray(x) ? x.join(", ") : (x ?? ""))
    .trim()
    .replace(/[.,;]+$/, "");

export const platePrompt = (
  b: Brief,
) => `An illustrated cosy room, warm hand-painted gouache and watercolour washes with crisp fine ink linework, an original storybook style.
${[b.room, b.view, b.details, b.lamp].map(clause).join(". ")}, switched off: the shade dark, no glow.${b.animal ? ` ${clause(b.animal)}.` : ""}
Composition: the cup and the lamp sit together near the centre of the picture, beside a plain window whose glass is clear of plants and objects.
${b.animal ? `The only creature is the ${clause(b.animal).split(/[,;]/)[0]}: no people, no other animals` : "The room is empty: no people, no animals"}, no text or signs, and nobody in the view outside. Soft, flat, neutral overcast daylight everywhere, no sunbeams, no rain, no snow, no dramatic shadows. The window glass is clean and clear, its frames and mullions crisp. The drink is still, with nothing rising from it. Wide 16:9 view at eye level.`;
