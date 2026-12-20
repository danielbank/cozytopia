/** A plain object, not null or an array: what parsed JSON must be before its fields are read. */
export const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
