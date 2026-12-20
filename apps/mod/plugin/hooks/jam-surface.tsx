// PROTOTYPE (Jam): the keyboard picture. The keys are played in the hooks
// module, typed at the prompt (its prompt.edit hook) or, after a click here,
// forwarded from this surface.
//
// `surface.post` sends one message a frame and a later one replaces an unsent
// one, so every post carries the last few keys, numbered; the hooks module
// plays only those it hasn't seen.

import type { ClientModule, ClientKeyEvent } from "claude-code";

export type JamProps = {
  keyPc: number;
  /** How each note above the tonic lights, from the player: `lights[semis mod 12]`. */
  lights: ("chord" | "scale" | "out")[];
  chord: string | null;
  keyName: string;
  jamming: boolean;
  octave: number;
  pedal: boolean;
  wobble: boolean;
  voice: string;
  level: number;
  lit: string;
  /** The keys, from the player: [letter, semitones above the tonic]. */
  white: [string, number][];
  /** [letter, semitones, index of the white key to its left]. */
  black: [string, number, number][];
};

type Sent = { seq: number; key: string; shift?: true };
type State = { seq: number; outbox: Sent[] };

const NAMES = ["C", "D♭", "D", "E♭", "E", "F", "G♭", "G", "A♭", "A", "B♭", "B"];
const CELL = 4;
const INDENT = 1;

const mod12 = (n: number) => ((n % 12) + 12) % 12;

const Jam: ClientModule<JamProps, State> = (props, surface) => {
  const { Box, Text } = surface.elements;
  if (surface.state === undefined) {
    surface.setState({ seq: 0, outbox: [] });
    surface.onKey((ev: ClientKeyEvent) => {
      if (ev.ctrl) return;
      const cur = surface.state ?? { seq: 0, outbox: [] };
      const seq = cur.seq + 1;
      const sent: Sent = ev.shift ? { seq, key: ev.key, shift: true } : { seq, key: ev.key };
      const outbox = [...cur.outbox, sent].slice(-24);
      surface.post({ keys: outbox });
      surface.setState({ seq, outbox });
    });
  }
  const s = props;

  const pc = (semis: number) => mod12(props.keyPc + semis);
  const look = (semis: number, letter: string) => {
    const light = props.lights[mod12(semis)];
    const chordTone = light === "chord";
    const pressed = s.lit === letter;
    return {
      color: pressed ? "warning" : chordTone ? "claude" : undefined,
      bold: chordTone || pressed,
      dimColor: light === "out" && !pressed,
    };
  };
  const cell = (letter: string, semis: number, label: string, key: string) => (
    <Box key={key} width={CELL}>
      <Text {...look(semis, letter)}>{label}</Text>
    </Box>
  );
  // Black keys: each starts half a cell past the white key to its left, so it
  // sits between that key and the next.
  const blackRow = (labelOf: (letter: string, semis: number) => string, tag: string) => {
    const cells = [];
    let col = 0;
    for (const [letter, semis, left] of props.black as [string, number, number][]) {
      const at = INDENT + left * CELL + CELL / 2;
      if (at > col)
        cells.push(
          <Box key={`${tag}g${letter}`} width={at - col}>
            <Text> </Text>
          </Box>,
        );
      cells.push(cell(letter, semis, labelOf(letter, semis), `${tag}${letter}`));
      col = at + CELL;
    }
    return <Box flexDirection="row">{cells}</Box>;
  };
  const whiteRow = (labelOf: (letter: string, semis: number) => string, tag: string) => (
    <Box flexDirection="row">
      <Box width={INDENT}>
        <Text> </Text>
      </Box>
      {props.white.map(([letter, semis]: [string, number]) => cell(letter, semis, labelOf(letter, semis), `${tag}${letter}`))}
    </Box>
  );
  const name = (_: string, semis: number) => NAMES[pc(semis)]!;
  const letter = (l: string) => l;
  const on = (b: boolean) => (b ? "on" : "off");
  const oct = s.octave === 0 ? "0" : s.octave > 0 ? `+${s.octave}` : String(s.octave);

  return (
    <Box flexDirection="column">
      <Text>
        <Text color="claude" bold>
          Jam{" "}
        </Text>
        <Text>{props.keyName}</Text>
        <Text dimColor> · </Text>
        <Text color="claude">{props.chord ?? "…"}</Text>
        <Text dimColor>
          {" "}
          · {s.voice} · octave {oct} · pedal {on(s.pedal)} · wobble {on(s.wobble)} · vol {Math.round(s.level * 100)}
        </Text>
      </Text>
      <Text> </Text>
      {blackRow(letter, "bl")}
      {blackRow(name, "bn")}
      {whiteRow(letter, "wl")}
      {whiteRow(name, "wn")}
      <Text> </Text>
      <Text dimColor>bright: the chord · plain: the scale · dim: outside it</Text>
      <Text dimColor>n/m octave · ⇧ one note up · z sound · x wobble · space pedal · ,/. volume · esc leaves</Text>
    </Box>
  );
};

export default Jam;
