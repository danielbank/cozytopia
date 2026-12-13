/**
 * Recorded streams: OpenUI Lang programs replayed through the same Renderer
 * path as live model output. Used for the bundled scenes, for filming, and
 * whenever live generation is Resting.
 *
 * Written top-down in reading order (the room appears, then the music, then
 * the board), the same order the system prompt will ask the model for.
 */

export interface RecordedStream {
  id: string;
  title: string;
  /** The request this answers. The app writes it into the Vibe sticky (the model never does). */
  prompt: string;
  program: string;
}

export const RAINY_TOKYO: RecordedStream = {
  id: "rainy-tokyo-2am",
  title: "Rainy Tokyo, 2am",
  prompt: "a rainy Tokyo apartment at 2am 🌧️ slow piano, a warm desk lamp, nowhere to be",
  program: [
    'root = Room("Rainy Tokyo, 2am", scene, track, board, radio)',
    'scene = Scene("kachidoki-panoramic-nook", 2, [lamp, tea, rain])',
    'lamp = Lamp("lamp", "warm", 0.8)',
    'tea = Steam("teacup", 0.8)',
    "rain = Rain(0.65, 0.25)",
    'track = Track("autumn-leaves", 70, [keys, bass, drums, lead], [vinyl, drizzle], [beat, feel, soft])',
    "beat = Beat(2, [thump, hats, snap])",
    'thump = Hit("kick", [0, 10, 16, 26])',
    'hats = Hit("hat", [0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 30], [3, 11, 19, 27])',
    'snap = Hit("rim", [4, 12, 20, 28], [15, 31])',
    "feel = Feel(0.65, 0.4)",
    "soft = Intensity(0.35)",
    'keys = Player("keys")',
    'bass = Player("bass")',
    'vinyl = Bed("crackle", 0.35)',
    'drizzle = Bed("rain", 0.45)',
    'drums = Player("drums")',
    'lead = Player("lead", "vibes")',
    "board = Board([plan, words])",
    'plan = Sticky("## Tonight\\n- [ ] Read chapter 4 (*photosynthesis*)\\n- [ ] 20 flashcards\\n- [ ] Outline the lab report\\n- [x] Make tea 🍵", "mint")',
    'words = Sticky("## Rainy night words 🌧️\\n| Japanese | say it | English |\\n|---|---|---|\\n| 雨 | ame | rain |\\n| 夜 | yoru | night |\\n| 傘 | kasa | umbrella |\\n| お茶 | ocha | tea |", "lavender")',
    "radio = Radio([sax, piano, dawn])",
    'sax = Suggest("sax instead of vibes", @ToAssistant("Switch the lead to sax"))',
    'piano = Suggest("just piano and rain", @ToAssistant("Only the keys now, and turn the rain sound up"))',
    'dawn = Suggest("fast-forward to dawn", @ToAssistant("Make it 6am, with the first light"))',
  ].join("\n"),
};
