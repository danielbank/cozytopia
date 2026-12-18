"use client";

/**
 * A sticky's markdown, with live task-list checkboxes (and math, loaded when
 * a sticky has some). Its own module so the room's library can load it
 * lazily: react-markdown stays out of the Lobby's first load.
 */

import { useEffect, useMemo, useRef } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { useFitMath, useMath } from "./math";

export function BoardMarkdown({ text, onToggle }: { text: string; onToggle: (line: number) => void }) {
  const toggle = useRef(onToggle);
  useEffect(() => {
    toggle.current = onToggle;
  });
  // Stable per text: new component types each render would remount the
  // checkboxes mid-click.
  const components = useMemo<Components>(() => {
    const lines = text.split("\n");
    return {
      li({ node, className, children }) {
        if (!className?.includes("task-list-item")) return <li>{children}</li>;
        const line = (node?.position?.start.line ?? 1) - 1;
        const done = /\[[xX]\]/.test(lines[line] ?? "");
        return (
          <li className="board-task">
            <input
              type="checkbox"
              checked={done}
              onChange={() => toggle.current(line)}
              onPointerDown={(e) => e.stopPropagation()}
              onDoubleClick={(e) => e.stopPropagation()}
              aria-label={done ? "Mark not done" : "Mark done"}
            />
            <span className={done ? "line-through opacity-80" : ""}>{children}</span>
          </li>
        );
      },
      // GFM's own (disabled) checkbox is replaced by ours above.
      input({ type, ...rest }) {
        return type === "checkbox" ? null : <input type={type} {...rest} />;
      },
      a({ children, href }) {
        return (
          <a href={href} target="_blank" rel="noopener noreferrer" className="underline" onPointerDown={(e) => e.stopPropagation()}>
            {children}
          </a>
        );
      },
    };
  }, [text]);
  const math = useMath(text);
  const box = useRef<HTMLDivElement>(null);
  useFitMath(box, !!math, text);
  return (
    <div ref={box} className="sticky-md text-[13px] leading-snug">
      <ReactMarkdown
        remarkPlugins={math ? [remarkGfm, ...math.remark] : [remarkGfm]}
        rehypePlugins={math?.rehype}
        components={components}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}
