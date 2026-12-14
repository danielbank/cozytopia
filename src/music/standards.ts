/**
 * The repertoire: the Changes of jazz standards, as compact chord charts in
 * each tune's usual key. Only the chord changes are encoded — never the
 * melodies — and the Track plays them in a lo-fi treatment, reharmonized a
 * little differently on every Chorus.
 *
 * Charts follow common lead-sheet versions, simplified to at most two chords
 * per bar.
 */

import { parseChart, parsePitchClass, type Bar } from "./chords";

export type Mood = "major" | "minor";
export type Feel = "swing" | "ballad" | "bossa" | "modal" | "blues";

export interface Standard {
  id: string;
  title: string;
  /** Tonic pitch class of the chart's usual key. */
  key: number;
  mood: Mood;
  feel: Feel;
  /** Comfortable lo-fi tempo range, BPM. */
  tempo: readonly [number, number];
  /** One Chorus. */
  bars: readonly Bar[];
}

interface Spec {
  id: string;
  title: string;
  key: string;
  mood: Mood;
  feel: Feel;
  tempo: [number, number];
  chart: string;
}

const x = (bars: string, n: number) => Array.from({ length: n }, () => bars).join(" | ");

const SPECS: Spec[] = [
  {
    id: "autumn-leaves",
    title: "Autumn Leaves",
    key: "G",
    mood: "minor",
    feel: "swing",
    tempo: [66, 84],
    chart: [
      "Cm7 | F7 | Bbmaj7 | Ebmaj7 | Am7b5 | D7b9 | Gm6 | Gm6",
      "Cm7 | F7 | Bbmaj7 | Ebmaj7 | Am7b5 | D7b9 | Gm6 | Gm6",
      "Am7b5 | D7b9 | Gm6 | Gm6 | Cm7 | F7 | Bbmaj7 | Ebmaj7",
      "Am7b5 | D7b9 | Gm7 Gb7 | Fm7 E7 | Ebmaj7 | Am7b5 D7b9 | Gm6 | Gm6",
    ].join(" | "),
  },
  {
    id: "blue-bossa",
    title: "Blue Bossa",
    key: "C",
    mood: "minor",
    feel: "bossa",
    tempo: [72, 90],
    chart: "Cm7 | Cm7 | Fm7 | Fm7 | Dm7b5 | G7b9 | Cm7 | Cm7 | Ebm7 | Ab7 | Dbmaj7 | Dbmaj7 | Dm7b5 | G7b9 | Cm7 | Dm7b5 G7b9",
  },
  {
    id: "solar",
    title: "Solar",
    key: "C",
    mood: "minor",
    feel: "swing",
    tempo: [70, 88],
    chart: "Cmmaj7 | Cmmaj7 | Gm7 | C7 | Fmaj7 | Fmaj7 | Fm7 | Bb7 | Ebmaj7 | Ebm7 Ab7 | Dbmaj7 | Dm7b5 G7b9",
  },
  {
    id: "all-the-things",
    title: "All the Things You Are",
    key: "Ab",
    mood: "major",
    feel: "swing",
    tempo: [68, 86],
    chart: [
      "Fm7 | Bbm7 | Eb7 | Abmaj7 | Dbmaj7 | Dm7 G7 | Cmaj7 | Cmaj7",
      "Cm7 | Fm7 | Bb7 | Ebmaj7 | Abmaj7 | Am7 D7 | Gmaj7 | Gmaj7",
      "Am7 | D7 | Gmaj7 | Gmaj7 | F#m7 | B7 | Emaj7 | C7alt",
      "Fm7 | Bbm7 | Eb7 | Abmaj7 | Dbmaj7 | Dbm7 Gb7 | Abmaj7 | Bdim7 | Bbm7 | Eb7 | Abmaj7 | Gm7b5 C7b9",
    ].join(" | "),
  },
  {
    id: "never-another-you",
    title: "There Will Never Be Another You",
    key: "Eb",
    mood: "major",
    feel: "swing",
    tempo: [72, 90],
    chart: [
      "Ebmaj7 | Ebmaj7 | Dm7b5 | G7b9 | Cm7 | Cm7 | Bbm7 | Eb7",
      "Abmaj7 | Db7 | Ebmaj7 | Cm7 | F7 | F7 | Fm7 | Bb7",
      "Ebmaj7 | Ebmaj7 | Dm7b5 | G7b9 | Cm7 | Cm7 | Bbm7 | Eb7",
      "Abmaj7 | Db7 | Ebmaj7 | Am7b5 D7b9 | Gm7 C7 | Fm7 Bb7 | Ebmaj7 | Fm7 Bb7",
    ].join(" | "),
  },
  {
    id: "misty",
    title: "Misty",
    key: "Eb",
    mood: "major",
    feel: "ballad",
    tempo: [60, 72],
    chart: [
      "Ebmaj7 | Bbm7 Eb7 | Abmaj7 | Abm7 Db7 | Ebmaj7 Cm7 | Fm7 Bb7 | Gm7 C7 | Fm7 Bb7",
      "Ebmaj7 | Bbm7 Eb7 | Abmaj7 | Abm7 Db7 | Ebmaj7 Cm7 | Fm7 Bb7 | Ebmaj7 | Bbm7 Eb7",
      "Bbm7 | Eb7 | Abmaj7 | Abmaj7 | Am7 | D7 | Fm7 | Bb7",
      "Ebmaj7 | Bbm7 Eb7 | Abmaj7 | Abm7 Db7 | Ebmaj7 Cm7 | Fm7 Bb7 | Ebmaj7 | Fm7 Bb7",
    ].join(" | "),
  },
  {
    id: "fly-me-to-the-moon",
    title: "Fly Me to the Moon",
    key: "C",
    mood: "major",
    feel: "swing",
    tempo: [72, 92],
    chart: [
      "Am7 | Dm7 | G7 | Cmaj7 | Fmaj7 | Bm7b5 | E7b9 | Am7 A7",
      "Dm7 | G7 | Cmaj7 | Am7 | Dm7 | G7 | Cmaj7 | Bm7b5 E7b9",
      "Am7 | Dm7 | G7 | Cmaj7 | Fmaj7 | Bm7b5 | E7b9 | Am7 A7",
      "Dm7 | G7 | Em7 | A7 | Dm7 | G7 | Cmaj7 | Bm7b5 E7b9",
    ].join(" | "),
  },
  {
    id: "satin-doll",
    title: "Satin Doll",
    key: "C",
    mood: "major",
    feel: "swing",
    tempo: [74, 92],
    chart: [
      x("Dm7 G7 | Dm7 G7 | Em7 A7 | Em7 A7 | Am7 D7 | Abm7 Db7 | Cmaj7 | Cmaj7", 2),
      "Gm7 | C7 | Fmaj7 | Fmaj7 | Am7 | D7 | Dm7 | G7",
      "Dm7 G7 | Dm7 G7 | Em7 A7 | Em7 A7 | Am7 D7 | Abm7 Db7 | Cmaj7 | Cmaj7",
    ].join(" | "),
  },
  {
    id: "a-train",
    title: "Take the “A” Train",
    key: "C",
    mood: "major",
    feel: "swing",
    tempo: [78, 96],
    chart: [
      x("Cmaj7 | Cmaj7 | D7 | D7 | Dm7 | G7 | Cmaj7 | Dm7 G7", 2),
      "Fmaj7 | Fmaj7 | Fmaj7 | Fmaj7 | D7 | D7 | Dm7 | G7",
      "Cmaj7 | Cmaj7 | D7 | D7 | Dm7 | G7 | Cmaj7 | Dm7 G7",
    ].join(" | "),
  },
  {
    id: "f-blues",
    title: "Jazz blues in F",
    key: "F",
    mood: "major",
    feel: "blues",
    tempo: [70, 90],
    chart: "F7 | Bb7 | F7 | Cm7 F7 | Bb7 | Bdim7 | F7 | Am7b5 D7b9 | Gm7 | C7 | F7 D7b9 | Gm7 C7",
  },
  {
    id: "minor-blues",
    title: "Minor blues in C",
    key: "C",
    mood: "minor",
    feel: "blues",
    tempo: [66, 84],
    chart: "Cm7 | Cm7 | Cm7 | Cm7 | Fm7 | Fm7 | Cm7 | Cm7 | Ab7 | G7alt | Cm7 | Dm7b5 G7b9",
  },
  {
    id: "rhythm-changes",
    title: "Rhythm changes",
    key: "Bb",
    mood: "major",
    feel: "swing",
    tempo: [76, 96],
    chart: [
      x("Bbmaj7 Gm7 | Cm7 F7 | Dm7 G7 | Cm7 F7 | Fm7 Bb7 | Ebmaj7 Edim7 | Dm7 G7 | Cm7 F7", 2),
      "D7 | D7 | G7 | G7 | C7 | C7 | F7 | F7",
      "Bbmaj7 Gm7 | Cm7 F7 | Dm7 G7 | Cm7 F7 | Fm7 Bb7 | Ebmaj7 Edim7 | Cm7 F7 | Bbmaj7",
    ].join(" | "),
  },
  {
    id: "days-of-wine",
    title: "Days of Wine and Roses",
    key: "F",
    mood: "major",
    feel: "ballad",
    tempo: [64, 80],
    chart: [
      "Fmaj7 | Eb7 | Am7 | D7b9 | Gm7 | Gm7 | Bbm7 | Eb7",
      "Fmaj7 | D7b9 | Gm7 | C7 | Am7 | D7b9 | Gm7 | C7",
      "Fmaj7 | Eb7 | Am7 | D7b9 | Gm7 | Gm7 | Bbm7 | Eb7",
      "Fmaj7 | D7b9 | Gm7 | Bbm7 Eb7 | Am7 D7b9 | Gm7 C7 | Fmaj7 | Gm7 C7",
    ].join(" | "),
  },
  {
    id: "beautiful-love",
    title: "Beautiful Love",
    key: "D",
    mood: "minor",
    feel: "swing",
    tempo: [66, 84],
    chart: [
      "Em7b5 | A7b9 | Dm7 | Dm7 | Gm7 | C7 | Fmaj7 | Em7b5 A7b9",
      "Dm7 | G7 | Bbmaj7 | A7b9 | Dm7 | Bb7 A7b9 | Dm7 | Em7b5 A7b9",
      "Em7b5 | A7b9 | Dm7 | Dm7 | Gm7 | C7 | Fmaj7 | Em7b5 A7b9",
      "Dm7 | Bb7 A7b9 | Dm7 | Bb7 A7b9 | Dm7 | Em7b5 A7b9 | Dm7 | Em7b5 A7b9",
    ].join(" | "),
  },
  {
    id: "summertime",
    title: "Summertime",
    key: "A",
    mood: "minor",
    feel: "ballad",
    tempo: [60, 76],
    chart: "Am6 | E7b9 | Am6 | Am6 | Dm7 | Dm7 | Bm7b5 | E7b9 | Am6 | E7b9 | Am6 | A7 | Dm7 | E7b9 | Am6 | Bm7b5 E7b9",
  },
  {
    id: "lady-bird",
    title: "Lady Bird",
    key: "C",
    mood: "major",
    feel: "swing",
    tempo: [70, 88],
    chart: "Cmaj7 | Cmaj7 | Fm7 | Bb7 | Cmaj7 | Cmaj7 | Bbm7 | Eb7 | Abmaj7 | Abmaj7 | Am7 | D7 | Dm7 | G7 | Cmaj7 Eb7 | Abmaj7 Db7",
  },
  {
    id: "just-friends",
    title: "Just Friends",
    key: "G",
    mood: "major",
    feel: "swing",
    tempo: [74, 92],
    chart: [
      "Cmaj7 | Cmaj7 | Cm7 | F7 | Gmaj7 | Gmaj7 | Bbm7 | Eb7",
      "Am7 | D7 | Bm7 | E7 | Am7 | D7 | Bm7 E7 | Am7 D7",
      "Cmaj7 | Cmaj7 | Cm7 | F7 | Gmaj7 | Gmaj7 | Bm7b5 | E7b9",
      "Am7 | Am7 | Cm7 | F7 | Gmaj7 E7b9 | Am7 D7 | Gmaj7 | Am7 D7",
    ].join(" | "),
  },
  {
    id: "blue-in-green",
    title: "Blue in Green",
    key: "D",
    mood: "minor",
    feel: "ballad",
    tempo: [58, 70],
    chart: "Bbmaj7#11 | A7alt | Dm7 Db7 | Cm7 F7 | Bbmaj7 | A7alt | Dm7 | E7alt | Am7 | Dm7",
  },
  {
    id: "sentimental-mood",
    title: "In a Sentimental Mood",
    key: "D",
    mood: "minor",
    feel: "ballad",
    tempo: [58, 72],
    chart: [
      "Dm Dmmaj7 | Dm7 Dm6 | Gm Gmmaj7 | Gm7 Gm6 | Em7b5 | A7b9 | Dm7 G7 | Gm7 C7",
      "Dm Dmmaj7 | Dm7 Dm6 | Gm Gmmaj7 | Gm7 Gm6 | Em7b5 | A7b9 | Dm7 G7 | Fmaj7",
      "Dbmaj7 Bbm7 | Ebm7 Ab7 | Dbmaj7 Bbm7 | Ebm7 Ab7 | Dbmaj7 Bbm7 | Ebm7 Ab7 | Gm7 | C7",
      "Dm Dmmaj7 | Dm7 Dm6 | Gm Gmmaj7 | Gm7 Gm6 | Em7b5 | A7b9 | Dm7 G7 | Fmaj7",
    ].join(" | "),
  },
  {
    id: "cantaloupe",
    title: "Cantaloupe Island",
    key: "F",
    mood: "minor",
    feel: "modal",
    tempo: [76, 92],
    chart: [x("Fm7", 4), x("Db7", 4), x("Dm7", 4), x("Fm7", 4)].join(" | "),
  },
  {
    id: "maiden-voyage",
    title: "Maiden Voyage",
    key: "D",
    mood: "major",
    feel: "modal",
    tempo: [64, 80],
    chart: [x("D7sus", 4), x("F7sus", 4), x("D7sus", 4), x("F7sus", 4), x("Eb7sus", 4), x("C#m", 4), x("D7sus", 4), x("F7sus", 4)].join(" | "),
  },
  {
    id: "girl-from-ipanema",
    title: "The Girl from Ipanema",
    key: "F",
    mood: "major",
    feel: "bossa",
    tempo: [70, 88],
    chart: [
      "Fmaj7 | Fmaj7 | G7 | G7 | Gm7 | Gb7 | Fmaj7 | Gb7",
      "Fmaj7 | Fmaj7 | G7 | G7 | Gm7 | Gb7 | Fmaj7 | Fmaj7",
      "Gbmaj7 | Gbmaj7 | B7 | B7 | F#m7 | F#m7 | D7 | D7",
      "Gm7 | Gm7 | Eb7 | Eb7 | Am7 | D7b9 | Gm7 | C7",
      "Fmaj7 | Fmaj7 | G7 | G7 | Gm7 | Gb7 | Fmaj7 | Gm7 C7",
    ].join(" | "),
  },
  {
    id: "corcovado",
    title: "Corcovado",
    key: "C",
    mood: "major",
    feel: "bossa",
    tempo: [66, 82],
    chart: [
      "D7 | D7 | Abdim7 | Abdim7 | Gm7 | C7 | Fmaj7 | Fmaj7",
      "Fm7 | Bb7 | Em7 | A7 | Dm7 | G7 | Em7 A7 | Dm7 G7",
      "D7 | D7 | Abdim7 | Abdim7 | Gm7 | C7 | Fmaj7 | Fmaj7",
      "Fm7 | Bb7 | Em7 | A7b9 | Dm7 | G7 | Cmaj7 | Dm7 G7",
    ].join(" | "),
  },
  {
    id: "song-for-my-father",
    title: "Song for My Father",
    key: "F",
    mood: "minor",
    feel: "bossa",
    tempo: [72, 90],
    chart: [
      x("Fm7 | Fm7 | Eb7 | Eb7 | Db7 | C7 | Fm7 | Fm7", 2),
      "Eb7 | Eb7 | Fm7 | Fm7 | Eb7 | Db7 C7 | Fm7 | Fm7",
    ].join(" | "),
  },
  {
    id: "black-orpheus",
    title: "Black Orpheus",
    key: "A",
    mood: "minor",
    feel: "bossa",
    tempo: [70, 86],
    chart: [
      "Am7 | Bm7b5 E7b9 | Am7 | Bm7b5 E7b9 | Am7 | Dm7 G7 | Cmaj7 | Fmaj7",
      "Bm7b5 | E7b9 | Am7 | Bm7b5 E7b9 | Am7 | Bm7b5 E7b9 | Em7b5 | A7b9",
      "Dm7 | G7 | Cmaj7 | Fmaj7 | Bm7b5 | E7b9 | Am7 | Bm7b5 E7b9",
      "Am7 | Dm7 G7 | Cmaj7 | Fmaj7 | Bm7b5 | E7b9 | Am7 | Bm7b5 E7b9",
    ].join(" | "),
  },
  {
    id: "stella-by-starlight",
    title: "Stella by Starlight",
    key: "Bb",
    mood: "major",
    feel: "ballad",
    tempo: [58, 74],
    chart: [
      "Em7b5 | A7b9 | Cm7 | F7 | Fm7 | Bb7 | Ebmaj7 | Ab7",
      "Bbmaj7 | Em7b5 A7b9 | Dm7 | Bbm7 Eb7 | Fmaj7 | Em7b5 A7b9 | Am7b5 | D7b9",
      "G7alt | G7alt | Cm7 | Cm7 | Ab7 | Ab7 | Bbmaj7 | Bbmaj7",
      "Em7b5 | A7b9 | Dm7b5 | G7b9 | Cm7b5 | F7b9 | Bbmaj7 | Bbmaj7",
    ].join(" | "),
  },
  {
    id: "my-funny-valentine",
    title: "My Funny Valentine",
    key: "C",
    mood: "minor",
    feel: "ballad",
    tempo: [56, 70],
    chart: [
      "Cm | Cmmaj7 | Cm7 | Cm6 | Abmaj7 | Fm7 | Dm7b5 | G7b9",
      "Cm | Cmmaj7 | Cm7 | Cm6 | Abmaj7 | Fm7 | Fm7 Bb7 | Ebmaj7",
      "Ebmaj7 Fm7 | Gm7 Fm7 | Ebmaj7 Fm7 | Gm7 Fm7 | Cm7 | Fm7 Bb7 | Ebmaj7 | Dm7b5 G7b9",
      "Cm | Cmmaj7 | Cm7 | Cm6 | Abmaj7 | Dm7b5 G7b9 | Cm | Am7b5 | Abmaj7 | Fm7 Bb7 | Ebmaj7 | Dm7b5 G7b9",
    ].join(" | "),
  },
  {
    id: "so-what",
    title: "So What",
    key: "D",
    mood: "minor",
    feel: "modal",
    tempo: [70, 90],
    chart: [x("Dm11", 16), x("Ebm11", 8), x("Dm11", 8)].join(" | "),
  },
  {
    // A 6/4 waltz-like blues on the record, played here as twelve 4/4 bars.
    id: "footprints",
    title: "Footprints",
    key: "C",
    mood: "minor",
    feel: "modal",
    tempo: [68, 86],
    chart: [x("Cm11", 4), "Fm11 | Fm11 | Cm11 | Cm11", "F#m7b5 B7alt | E7alt A7alt | D7alt Db7#11 | Cm11"].join(" | "),
  },
  {
    id: "little-sunflower",
    title: "Little Sunflower",
    key: "D",
    mood: "minor",
    feel: "modal",
    tempo: [66, 84],
    chart: x([x("Dm9", 8), x("Ebmaj7#11", 4), x("Dmaj7", 4)].join(" | "), 2),
  },
  {
    // Ellington and Tizol's: a long vamp on the dominant, then a bridge round the cycle.
    id: "caravan",
    title: "Caravan",
    key: "F",
    mood: "minor",
    feel: "modal",
    tempo: [66, 84],
    chart: [
      x([x("C7b9", 12), x("Fm6", 4)].join(" | "), 2),
      x("F7", 4),
      x("Bb7", 4),
      x("Eb7", 4),
      "Abmaj7 | Abmaj7 | Dm7b5 | G7alt",
      x("C7b9", 12),
      x("Fm6", 4),
    ].join(" | "),
  },
  {
    id: "blues-for-alice",
    title: "Blues for Alice",
    key: "F",
    mood: "major",
    feel: "blues",
    tempo: [74, 92],
    chart: "Fmaj7 | Em7b5 A7b9 | Dm7 G7 | Cm7 F7 | Bb7 | Bbm7 Eb7 | Am7 D7 | Abm7 Db7 | Gm7 | C7 | Fmaj7 D7 | Gm7 C7",
  },
  {
    // A 6/8 blues on the record, played here as twelve 4/4 bars.
    id: "all-blues",
    title: "All Blues",
    key: "G",
    mood: "major",
    feel: "blues",
    tempo: [66, 84],
    chart: [x("G7", 4), "Gm7 | Gm7 | G7 | G7 | D7#9 | Eb7#9 D7#9 | G7 | G7"].join(" | "),
  },
  {
    id: "wave",
    title: "Wave",
    key: "D",
    mood: "major",
    feel: "bossa",
    tempo: [72, 90],
    chart: [
      "Dmaj7 | Bbdim7 | Am7 | D7b9 | Gmaj7 | Gm6 | F#7b9 | B7b9 | E9 | Bb7 A7 | Dmaj7 | Em7 A7",
      "Dmaj7 | Bbdim7 | Am7 | D7b9 | Gmaj7 | Gm6 | F#7b9 | B7b9 | E9 | Bb7 A7 | Dmaj7 | Dmaj7",
      "Gm7 | C7 | Fmaj7 | Fmaj7 | Fm7 | Bb7 | E9 | Bb7 A7",
      "Dmaj7 | Bbdim7 | Am7 | D7b9 | Gmaj7 | Gm6 | F#7b9 | B7b9 | E9 | Bb7 A7 | Dmaj7 | Em7 A7",
    ].join(" | "),
  },
  {
    id: "recorda-me",
    title: "Recorda Me",
    key: "A",
    mood: "minor",
    feel: "bossa",
    tempo: [72, 90],
    chart: "Am7 | Am7 | Cm7 | Cm7 | Bbmaj7#11 | Bbmaj7#11 | Am7 | Am7 | Bm7b5 | E7alt | Am7 | Am7 | Bbmaj7#11 | Bbmaj7#11 | Bm7b5 | E7alt",
  },
  {
    id: "green-dolphin-street",
    title: "On Green Dolphin Street",
    key: "Eb",
    mood: "major",
    feel: "swing",
    tempo: [70, 88],
    chart: [
      "Ebmaj7 | Ebmaj7 | Ebm7 | Ebm7 | F7 | F7 | Emaj7 | Emaj7",
      "Fm7 Bb7 | Ebmaj7 | Bbm7 Eb7 | Abmaj7 | Dbm7 Gb7 | Bmaj7 | Fm7 | Bb7",
      "Ebmaj7 | Ebmaj7 | Ebm7 | Ebm7 | F7 | F7 | Emaj7 | Emaj7",
      "Fm7 Bb7 | Gm7 C7 | Fm7 Bb7 | Ebmaj7 | Gm7b5 C7b9 | Fm7 Bb7 | Ebmaj7 | Fm7 Bb7",
    ].join(" | "),
  },
  {
    id: "alone-together",
    title: "Alone Together",
    key: "D",
    mood: "minor",
    feel: "swing",
    tempo: [66, 84],
    chart: [
      "Dm6 | Em7b5 A7b9 | Dm6 | Em7b5 A7b9 | Am7b5 | D7b9 | Gm7 | Gm7 | Gm7b5 | C7b9 | Fmaj7 | Em7b5 A7b9 | Dm6 | Em7b5 A7b9",
      "Dm6 | Em7b5 A7b9 | Dm6 | Em7b5 A7b9 | Am7b5 | D7b9 | Gm7 | Gm7 | Gm7b5 | C7b9 | Fmaj7 | Em7b5 A7b9 | Dm6 | Dm6",
      "Am7b5 | D7b9 | Gm7 | Gm7 | Gm7b5 | C7b9 | Fmaj7 | Em7b5 A7b9",
      "Dm6 | Em7b5 A7b9 | Dm6 | Em7b5 A7b9 | Am7b5 | D7b9 | Gm7 | Gm7 | Gm7b5 | C7b9 | Fmaj7 | Em7b5 A7b9 | Dm6 | Em7b5 A7b9",
    ].join(" | "),
  },
  {
    id: "softly-as-in-a-morning-sunrise",
    title: "Softly, as in a Morning Sunrise",
    key: "C",
    mood: "minor",
    feel: "swing",
    tempo: [68, 86],
    chart: [
      x("Cm7 | Dm7b5 G7b9", 4),
      x("Cm7 | Dm7b5 G7b9", 4),
      "Gm7b5 | C7b9 | Fm7 | Bb7 | Ebmaj7 | Abmaj7 | Dm7b5 | G7b9",
      x("Cm7 | Dm7b5 G7b9", 4),
    ].join(" | "),
  },
  {
    id: "round-midnight",
    title: "’Round Midnight",
    key: "Eb",
    mood: "minor",
    feel: "ballad",
    tempo: [54, 68],
    chart: [
      "Ebm7 Cm7b5 | Fm7b5 Bb7b9 | Ebm7 Ab7 | Bbm7 Eb7 | Abm7 Db7 | Gbmaj7 B7 | Fm7b5 Bb7b9 | Ebm7 Bb7alt",
      "Ebm7 Cm7b5 | Fm7b5 Bb7b9 | Ebm7 Ab7 | Bbm7 Eb7 | Abm7 Db7 | Gbmaj7 B7 | Fm7b5 Bb7b9 | Ebm7",
      "Cm7b5 | F7b9 | Bbm7 Eb7 | Abm7 Db7 | Cm7b5 | F7b9 | Bb7sus | Bb7alt",
      "Ebm7 Cm7b5 | Fm7b5 Bb7b9 | Ebm7 Ab7 | Bbm7 Eb7 | Abm7 Db7 | Gbmaj7 B7 | Fm7b5 Bb7b9 | Ebm7",
    ].join(" | "),
  },
  {
    id: "body-and-soul",
    title: "Body and Soul",
    key: "Db",
    mood: "major",
    feel: "ballad",
    tempo: [52, 66],
    chart: [
      "Ebm7 Bb7 | Ebm7 Ab7 | Dbmaj7 Gb7 | Fm7b5 Bb7b9 | Ebm7 Ebmmaj7 | Ebm7 Ab7 | Fm7 E7 | Ebm7 Ab7",
      "Ebm7 Bb7 | Ebm7 Ab7 | Dbmaj7 Gb7 | Fm7b5 Bb7b9 | Ebm7 Ebmmaj7 | Ebm7 Ab7 | Dbmaj7 | Dbmaj7",
      "Dmaj7 Em7 | F#m7 Em7 | Dmaj7 | Em7 A7 | Dm7 G7 | Cmaj7 | Bbmaj7 | Fm7b5 Bb7b9",
      "Ebm7 Bb7 | Ebm7 Ab7 | Dbmaj7 Gb7 | Fm7b5 Bb7b9 | Ebm7 Ebmmaj7 | Ebm7 Ab7 | Dbmaj7 | Dbmaj7",
    ].join(" | "),
  },
  {
    id: "nature-boy",
    title: "Nature Boy",
    key: "D",
    mood: "minor",
    feel: "ballad",
    tempo: [56, 72],
    chart: [
      "Dm Dmmaj7 | Dm7 Dm6 | Em7b5 | A7b9 | Dm Dmmaj7 | Dm7 Dm6 | Gm7 | A7b9",
      "Gm Gmmaj7 | Gm7 Gm6 | Dm Dmmaj7 | Dm7 Dm6 | Bbmaj7 | Em7b5 A7b9 | Dm | Em7b5 A7b9",
      "Dm Dmmaj7 | Dm7 Dm6 | Em7b5 | A7b9 | Dm Dmmaj7 | Dm7 Dm6 | Gm7 | A7b9",
      "Gm Gmmaj7 | Gm7 Gm6 | Dm Dmmaj7 | Dm7 Dm6 | Bbmaj7 | Em7b5 A7b9 | Dm | Dm",
    ].join(" | "),
  },
];

export const STANDARDS: readonly Standard[] = SPECS.map((s) => {
  const key = parsePitchClass(s.key);
  return { id: s.id, title: s.title, key, mood: s.mood, feel: s.feel, tempo: s.tempo, bars: parseChart(s.chart, key) };
});

export function getStandard(id: string): Standard | undefined {
  return STANDARDS.find((s) => s.id === id);
}

export function standardsFor(mood: Mood): Standard[] {
  return STANDARDS.filter((s) => s.mood === mood);
}
