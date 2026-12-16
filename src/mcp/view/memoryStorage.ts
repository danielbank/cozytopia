/**
 * PROTOTYPE (mcp-app branch): the Embedded Room keeps nothing (ticket 140).
 * Imported first, so every room module that reaches for localStorage gets a
 * fresh in-memory one and each render starts from the Snapshot alone.
 */
const data = new Map<string, string>();
const memory: Storage = {
  get length() {
    return data.size;
  },
  key: (i) => [...data.keys()][i] ?? null,
  getItem: (k) => data.get(k) ?? null,
  setItem: (k, v) => void data.set(k, String(v)),
  removeItem: (k) => void data.delete(k),
  clear: () => data.clear(),
};
if (typeof window !== "undefined") {
  for (const name of ["localStorage", "sessionStorage"] as const) Object.defineProperty(window, name, { value: memory, configurable: true });
}
