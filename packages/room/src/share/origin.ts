/** The first value of a header a proxy chain may have joined with commas. */
const first = (v: string | null) => v?.split(",")[0]?.trim() || null;

/** A host[:port] and nothing else, so a forged header can't put text into the page. */
const HOST = /^[A-Za-z0-9.-]+(:\d{1,5})?$|^\[[0-9A-Fa-f:.]+\](:\d{1,5})?$/;

/** Where this request was served from (`https://host`), behind a proxy or not. */
export function originOf(h: Headers, fallback = "http://localhost:3000"): string {
  const host = first(h.get("x-forwarded-host")) ?? first(h.get("host"));
  if (!host || !HOST.test(host)) return fallback;
  const fwd = first(h.get("x-forwarded-proto"));
  const proto = fwd === "http" || fwd === "https" ? fwd : /^(localhost|127\.|\[::1\])/.test(host) ? "http" : "https";
  return `${proto}://${host}`;
}
