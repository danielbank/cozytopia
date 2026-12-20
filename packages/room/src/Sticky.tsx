"use client";

/**
 * Sticky paper: a generic desk-sticky colour, an adhesive strip, lifted-corner
 * shadows and a slight curl. The
 * tilt is applied by the Board (stable per position), never here.
 */

import type { ReactNode } from "react";
import { PAPER, type PaperColor } from "./paper";

export function Paper({
  color,
  label,
  children,
  width = 230,
  minHeight = 200,
}: {
  color: PaperColor;
  label?: string;
  children: ReactNode;
  width?: number;
  minHeight?: number;
}) {
  // Mid-stream a colour can be half-typed ("mi" before "mint"): fall back
  // instead of crashing, so the paper never flickers.
  const p = PAPER[color] ?? PAPER.butter;
  return (
    <div
      className="sticky-paper relative flex flex-col px-4 pb-4 pt-5"
      style={{
        width,
        minHeight,
        color: p.ink,
        backgroundColor: p.bg,
        backgroundImage: [
          `linear-gradient(to bottom, ${p.edge} 0, ${p.edge} 14px, transparent 14px)`,
          "linear-gradient(135deg, transparent 0%, transparent 78%, rgba(0,0,0,0.07) 100%)",
          "radial-gradient(rgba(0,0,0,0.035) 1px, transparent 1px)",
        ].join(","),
        backgroundSize: "100% 100%, 100% 100%, 4px 4px",
        borderBottomRightRadius: "18px 6px",
      }}
    >
      {label ? <span className="sticky-kind">{label}</span> : null}
      {children}
    </div>
  );
}

export const STICKY_CSS = `
.sticky-paper { box-shadow: 0 1px 2px rgba(0,0,0,.12), 0 6px 14px -6px rgba(0,0,0,.25); }
/* The kind, in the paper's top band (11px, near-full ink: readable on every paper). */
.sticky-kind {
  position: absolute; right: 8px; top: 1px; font-size: 11px; line-height: 12px; font-weight: 600;
  text-transform: uppercase; letter-spacing: .08em; color: color-mix(in srgb, currentColor 88%, transparent);
  transition: opacity .15s;
}
.sticky-paper::before, .sticky-paper::after {
  content: ""; position: absolute; z-index: -1; bottom: 10px; width: 46%; height: 22%;
  box-shadow: 0 14px 14px rgba(0,0,0,.32);
}
.sticky-paper::before { left: 8px; transform: rotate(-3.5deg); }
.sticky-paper::after { right: 8px; transform: rotate(4deg); }
.sticky-md > div > * + *, .sticky-md > * + * { margin-top: .35em; }
.sticky-md h1 { font-size: 1rem; font-weight: 700; }
.sticky-md h2, .sticky-md h3 { font-size: .875rem; font-weight: 600; }
.sticky-md ul { list-style: disc; padding-left: 1.1em; }
.sticky-md ol { list-style: decimal; padding-left: 1.3em; }
.sticky-md li:has(> input[type=checkbox]) { list-style: none; margin-left: -1.1em; }
.sticky-md input[type=checkbox] { margin-right: .4em; accent-color: currentColor; }
.sticky-md code { font-family: ui-monospace, Menlo, monospace; font-size: .85em; background: rgba(0,0,0,.08); border-radius: 3px; padding: 0 .25em; }
.sticky-md pre { background: rgba(0,0,0,.08); border-radius: 4px; padding: .4em .5em; overflow-x: auto; font-size: 11px; }
.sticky-md table { border-collapse: collapse; font-size: 11px; }
.sticky-md th, .sticky-md td { border: 1px solid rgba(0,0,0,.18); padding: .15em .4em; }
.sticky-md .katex { font-size: 1.1em; }
.sticky-md .katex-display { margin: .3em 0; overflow: hidden; padding: .1em 0; }
@keyframes sticky-slap { 0% { opacity: 0; transform: scale(1.12) translateY(-12px) } 60% { opacity: 1; transform: scale(.98) } 100% { transform: scale(1) } }
.sticky-arrive { animation: sticky-slap 380ms cubic-bezier(.25,1,.5,1) both; }
@keyframes sticky-fade { from { opacity: 0 } to { opacity: 1 } }
@media (prefers-reduced-motion: reduce) { .sticky-arrive { animation: sticky-fade 200ms ease-out both; } }
`;
