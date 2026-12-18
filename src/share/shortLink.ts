/**
 * Short Room links, `cozytopia.app/g/happy-new-year-john-k7f2`: readable words
 * from the greeting and a random tail, naming a Room link Cozytopia keeps (see
 * ./server/shortLinks). Pure, for the page, the server and the MCP tool alike.
 */

/** Where short links live on the site. */
export const SHORT_LINK_PATH = "/g/";

/** The words part, at most this long (whole words). */
export const MAX_WORDS_CHARS = 40;

/** The tail's letters: no 0/o, 1/l/i, so it reads back right from a card. 31⁴ ≈ 920,000 tails per set of words. */
const TAIL_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
const TAIL_LENGTH = 4;

/** What Share says under a short link. */
export const SHORT_LINK_NOTE = "Cozytopia keeps this card for at least 60 days. Anyone with the link can open it.";

/**
 * A short link's words from any text, usually the greeting: its first line,
 * without markdown, accents or punctuation, lower case, hyphens between
 * words, cut at a whole word. "## Happy New Year, John!" → "happy-new-year-john".
 * Empty when nothing readable is left.
 */
export function slugWords(text: string): string {
  const line = text.split("\n").find((l) => l.replace(/[#>*_`~\-\s|]/g, "") !== "") ?? "";
  const words = line
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (words.length <= MAX_WORDS_CHARS) return words;
  const cut = words.slice(0, MAX_WORDS_CHARS + 1);
  const end = cut.lastIndexOf("-");
  return (end > 0 ? cut.slice(0, end) : cut.slice(0, MAX_WORDS_CHARS)).replace(/-+$/, "");
}

/** A random tail, from `random` bytes (crypto's, in practice). */
export function tailFrom(random: Uint8Array): string {
  let out = "";
  for (let i = 0; i < TAIL_LENGTH; i++) out += TAIL_ALPHABET[random[i]! % TAIL_ALPHABET.length];
  return out;
}

const SLUG = new RegExp(`^(?:[a-z0-9]+-){1,${MAX_WORDS_CHARS}}[${TAIL_ALPHABET}]{${TAIL_LENGTH}}$`);

/** Whether `s` could be a short link's slug: words, then a tail. Anything else never reaches the store. */
export const isShortSlug = (s: unknown): s is string => typeof s === "string" && s.length <= MAX_WORDS_CHARS + 1 + TAIL_LENGTH && SLUG.test(s);

/**
 * Whether text sends people off the site: a web address, a markdown link to
 * one, or a bare domain. A short link is served from cozytopia.app, so one
 * carrying "verify your account at …" would borrow its name. Cozytopia's own
 * addresses are fine.
 */
export function hasOutsideLink(text: string): boolean {
  const t = text.replace(/\b(?:https?:\/\/)?(?:www\.)?cozytopia\.app\b[^\s)\]]*/gi, "");
  return /\b(?:https?|ftp):\/\/|\bwww\.|\]\(\s*[^)\s]+\)|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|io|app|co|me|ly|gg|xyz|info|biz|link|click|top|site|online|shop|ru|cn|tk|ml|ga|cf|gq|to|cc|us|uk|de)\b/i.test(t);
}
