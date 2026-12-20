// The eslint config every workspace starts from: Next's Core Web Vitals and
// TypeScript rules. A workspace's own eslint.config.mjs spreads it and adds its
// ignores.
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const base = [...nextVitals, ...nextTs];

export default base;
