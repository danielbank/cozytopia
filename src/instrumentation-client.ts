// Turn off @openuidev/react-lang's dev-only devtools auto-mount. On a fresh
// browser profile its hidden first-run help dialog swallows Escape (a
// capture-phase keydown that calls preventDefault), so a modal <dialog> won't
// close under `next dev`. The flag must be set before react-lang evaluates;
// Next runs this file before hydration. Production builds never include the
// widget, so this changes nothing there.
(globalThis as Record<symbol, unknown>)[Symbol.for("openui.devtools.autoMount")] = true;
