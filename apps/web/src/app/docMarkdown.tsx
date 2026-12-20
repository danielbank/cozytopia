/** How the site's plain pages (/agents, /privacy) draw their markdown: dark ink on paper. */

import type { Components } from "react-markdown";

export const md: Components = {
  h1: ({ children }) => <h1 className="font-script text-5xl leading-tight text-amber-900">{children}</h1>,
  h2: ({ children }) => <h2 className="mt-10 border-b border-amber-900/15 pb-1 text-xl font-semibold">{children}</h2>,
  h3: ({ children }) => <h3 className="mt-6 text-base font-semibold">{children}</h3>,
  p: ({ children }) => <p className="mt-3 leading-relaxed">{children}</p>,
  ul: ({ children }) => <ul className="mt-3 list-disc space-y-1.5 pl-5 leading-relaxed">{children}</ul>,
  a: ({ href, children }) => (
    <a href={href} className="break-all text-amber-800 underline underline-offset-2 hover:text-amber-950">
      {children}
    </a>
  ),
  code: ({ className, children }) =>
    className ? (
      <code className={className}>{children}</code>
    ) : (
      <code className="rounded bg-amber-900/10 px-1 py-px font-mono text-[0.88em]">{children}</code>
    ),
  pre: ({ children }) => (
    <pre className="mt-3 overflow-x-auto rounded bg-stone-900 p-3 font-mono text-[13px] leading-snug text-amber-50">{children}</pre>
  ),
  table: ({ children }) => (
    <div className="mt-3 overflow-x-auto">
      <table className="w-full border-collapse text-sm">{children}</table>
    </div>
  ),
  th: ({ children }) => <th className="border-b border-amber-900/25 px-2 py-1 text-left font-semibold">{children}</th>,
  td: ({ children }) => <td className="border-b border-amber-900/10 px-2 py-1 align-top">{children}</td>,
};
