/**
 * Scenes a student might type, for the scene suite. Most are hard for
 * Marking: odd glass (skylights, greenhouses, shop fronts, portholes, rose
 * windows), things in front of the glass, or no sky. `animal` names a
 * creature the student asked for: it should be in the plate, and any other
 * creature is a slip.
 */

export interface SceneCase {
  id: string;
  words: string;
  animal?: string;
}

export const SCENE_CASES: SceneCase[] = [
  { id: "treehouse", words: "a treehouse in the rain" },
  { id: "submarine", words: "a submarine bunk" },
  { id: "wizard", words: "a wizard's library tower" },
  { id: "dorm", words: "a college dorm at night" },
  { id: "sleeper", words: "a train sleeper cabin" },
  { id: "lighthouse", words: "a lighthouse keeper's room" },
  { id: "bay-window", words: "a bay window seat in a Victorian house, snowing" },
  { id: "attic-skylight", words: "an attic bedroom with a skylight" },
  { id: "houseboat", words: "a houseboat cabin with round portholes" },
  { id: "greenhouse", words: "a reading corner in a glass greenhouse" },
  { id: "castle-tower", words: "a castle tower room with narrow arched windows" },
  { id: "paris-cafe", words: "a corner table in a Paris cafe by the big shop window" },
  { id: "space-station", words: "a bunk on a space station looking at Earth" },
  { id: "rose-window", words: "a gothic library under a round rose window" },
  { id: "farmhouse-kitchen", words: "a farmhouse kitchen at dawn with a window over the sink" },
  { id: "city-loft", words: "a New York loft with huge grid windows at night" },
  { id: "cabin-stained", words: "a log cabin with a small stained glass window" },
  { id: "plant-sill", words: "a sunny study with lots of houseplants on the windowsill" },
  { id: "cat-bedroom", words: "a cosy bedroom with my cat asleep on the bed", animal: "cat" },
  { id: "dog-lodge", words: "a ski lodge with my dog snoozing by the fire", animal: "dog" },
];
