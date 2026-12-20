// katex/contrib/mhchem ships no types. Referenced here, not just included, so
// every program that compiles this file (the site's too) sees the declaration.
// eslint-disable-next-line @typescript-eslint/triple-slash-reference
/// <reference path="./katex-mhchem.d.ts" />
/**
 * Math and chemistry in a Sticky: LaTeX between double dollars (`$$\int_0^1 x\,dx$$`,
 * `$$\ce{2H2 + O2 -> 2H2O}$$`) drawn by KaTeX, with mhchem for `\ce`.
 *
 * KaTeX is loaded the first time a Sticky has some, never before. Its stylesheet
 * and fonts are served from our own `/katex/` (copied there by
 * scripts/copy-katex.mjs).
 *
 * A single `$` stays plain text, so "$5 or $10" is never math.
 *
 * The Embedded Room leaves math out: it's one bundle, and KaTeX would add ~94 KB
 * gzipped to every load. Its build defines COZY_EMBED, and `$$…$$` shows as written.
 */

import { useEffect, useLayoutEffect, useState, type RefObject } from "react";
import type { Options } from "react-markdown";

export type MathPlugins = { remark: NonNullable<Options["remarkPlugins"]>; rehype: NonNullable<Options["rehypePlugins"]> };

/** A closed `$$…$$` somewhere in the text. An unclosed one (the model mid-sentence) waits. */
export function hasMath(text: string): boolean {
  return /\$\$[^$]+\$\$/.test(text);
}

/** Whether this build draws math: the site does, the Embedded Room doesn't. */
export const MATH = process.env.COZY_EMBED !== "1";

const KATEX_CSS = "/katex/katex.min.css";

type Node = { type: string; children?: Node[]; data?: { hProperties?: { className?: string[] } } };

/**
 * A paragraph that is only `$$…$$` draws as display math (big, centred), as it
 * does in most editors. remark-math wants the `$$` on their own lines for that,
 * which nobody (and no model) reliably writes.
 */
export function remarkLoneMathDisplays() {
  return (tree: Node) => {
    const walk = (n: Node) => {
      const kids = n.children?.filter((c) => !(c.type === "text" && !("value" in c && String(c.value).trim())));
      if (n.type === "paragraph" && kids?.length === 1 && kids[0].type === "inlineMath") {
        const props = ((kids[0].data ??= {}).hProperties ??= {});
        props.className = ["language-math", "math-display"];
      }
      n.children?.forEach(walk);
    };
    walk(tree);
  };
}

let loaded: MathPlugins | null = null;
let loading: Promise<MathPlugins> | null = null;

/** Settles once KaTeX's stylesheet and the fonts it uses have loaded (widths change until then). */
let styled: Promise<unknown> = Promise.resolve();

function addStylesheet() {
  if (document.querySelector(`link[data-katex]`)) return;
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = KATEX_CSS;
  link.dataset.katex = "";
  styled = new Promise((done) => {
    link.onload = link.onerror = done;
  });
  document.head.appendChild(link);
}

function loadMath(): Promise<MathPlugins> {
  if (!MATH) return Promise.reject(new Error("No math in this build"));
  loading ??= Promise.all([import("remark-math"), import("rehype-katex"), import("katex/contrib/mhchem")])
    .then(([remarkMath, rehypeKatex]) => {
      addStylesheet();
      loaded = {
        remark: [[remarkMath.default, { singleDollarTextMath: false }], remarkLoneMathDisplays],
        // maxSize/maxExpand: a pasted or model-written formula can't blow up the Board.
        rehype: [[rehypeKatex.default, { maxSize: 8, maxExpand: 200, strict: "ignore", trust: false }]],
      };
      return loaded;
    })
    .catch((err) => {
      loading = null; // Offline or a failed chunk: the text shows as written; try again next time.
      throw err;
    });
  return loading;
}

/** The plugins once loaded, if this text needs them; until then the Sticky shows the raw `$$…$$`. */
export function useMath(text: string): MathPlugins | null {
  const needed = MATH && hasMath(text);
  const [plugins, setPlugins] = useState(loaded);
  useEffect(() => {
    if (!needed || plugins) return;
    let live = true;
    loadMath().then(
      (p) => live && setPlugins(p),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [needed, plugins]);
  return needed ? plugins : null;
}

/** Smallest a too-wide formula shrinks to; past that it's clipped rather than unreadable. */
const MIN_FIT = 0.5;

/**
 * A display formula wider than its Sticky shrinks until it fits (a swipe on a
 * Sticky drags it, so sideways scrolling isn't an option). Short ones stay full
 * size. Re-measured when the Sticky is resized.
 */
export function useFitMath(ref: RefObject<HTMLElement | null>, on: boolean, text: string) {
  useLayoutEffect(() => {
    const root = ref.current;
    if (!on || !root) return;
    const fit = () => {
      for (const display of root.querySelectorAll<HTMLElement>(".katex-display")) {
        const katex = display.firstElementChild as HTMLElement | null;
        if (!katex) continue;
        katex.style.zoom = "";
        const scale = display.clientWidth / display.scrollWidth;
        if (scale < 1) katex.style.zoom = String(Math.max(MIN_FIT, scale));
      }
    };
    fit();
    let live = true;
    styled.then(() => document.fonts.ready).then(() => live && fit());
    let width = root.clientWidth;
    const ro = new ResizeObserver(() => {
      if (root.clientWidth === width) return; // Only width matters, and fitting changes the height.
      width = root.clientWidth;
      fit();
    });
    ro.observe(root);
    return () => {
      live = false;
      ro.disconnect();
    };
  }, [ref, on, text]);
}
