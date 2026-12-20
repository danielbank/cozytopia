// Turn off @openuidev/react-lang's dev-only devtools auto-mount. On a fresh
// browser profile its hidden first-run help dialog swallows Escape (a
// capture-phase keydown that calls preventDefault), so a modal <dialog> won't
// close under `next dev`. The flag must be set before react-lang evaluates;
// Next runs this file before hydration. Production builds never include the
// widget, so this changes nothing there.
(globalThis as Record<symbol, unknown>)[Symbol.for("openui.devtools.autoMount")] = true;

// Vercel BotID on the room's AI, its painter, the 👎 and short Room links: the page
// proves it's a browser on each request to /api/generate, /api/paint,
// /api/feedback and /api/links, and the routes
// check that (checkBotId) before they spend the server's key. Skipped in
// development.
import { initBotId } from "botid/client/core";

initBotId({
  protect: [
    { path: "/api/generate", method: "POST" },
    { path: "/api/paint", method: "POST" },
    { path: "/api/feedback", method: "POST" },
    { path: "/api/links", method: "POST" },
  ],
});
