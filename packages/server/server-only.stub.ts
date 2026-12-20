// Stands in for the server-only package under vitest and vite-node, where the
// real one throws: it only exists to stop Next bundling these modules for the
// browser, and tests and scripts are never bundled for the browser.
export {};
