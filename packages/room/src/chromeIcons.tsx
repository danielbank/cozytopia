/**
 * The top bar's icons: one 16px grid, one 1.5 stroke, round ends, drawn to sit
 * with the How it's built card and the trash. No emoji: they change per
 * system and don't match the room's line work.
 */

import { PHONE } from "./media";

const Svg = ({ d }: { d: string }) => (
  <svg
    aria-hidden
    width="14"
    height="14"
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d={d} />
  </svg>
);

/** A pencil: change the room. */
export const PencilIcon = () => <Svg d="M10.5 2.5l3 3L6 13H3v-3zM9 4l3 3" />;
/** Two cards, one ahead: plan again. */
export const PlanIcon = () => <Svg d="M4.5 4.5V3h9v8h-1.5M2.5 5.5h9v8h-9zM4.5 8.5h5M4.5 11h3" />;
/** Four notes in a neat grid: manage the stickies (add one, or tidy them). */
export const StickiesIcon = () => <Svg d="M2.5 2.5h4.5v4.5H2.5zM9 2.5h4.5v4.5H9zM2.5 9h4.5v4.5H2.5zM9 9h4.5v4.5H9z" />;
/** A window frame: show the room's Windows. */
export const WindowIcon = () => <Svg d="M2.5 2.5h11v11h-11zM8 2.5v11M2.5 8h11" />;

/** Pill labels hide below md (the icon stays, and the word stays for screen readers). */
export const PILL_CSS = `
@media ${PHONE} {
  .pill-word { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0,0,0,0); white-space: nowrap; border: 0; }
}
`;

/** A filled play triangle: start the music. */
export const PlayIcon = () => (
  <svg aria-hidden width="10" height="10" viewBox="0 0 10 10">
    <path d="M2 1.2v7.6L8.6 5z" fill="currentColor" />
  </svg>
);
/** A close cross. */
export const CloseIcon = ({ size = 12 }: { size?: number }) => (
  <svg aria-hidden width={size} height={size} viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
    <path d="M3 3l8 8M11 3l-8 8" />
  </svg>
);
