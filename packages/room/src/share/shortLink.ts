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
export const isShortSlug = (s: unknown): s is string =>
  typeof s === "string" && s.length <= MAX_WORDS_CHARS + 1 + TAIL_LENGTH && SLUG.test(s);

/** Cozytopia's own hosts: an address on one of these stays on the site. */
const OWN_HOSTS = new Set(["cozytopia.app", "www.cozytopia.app"]);

/** Top-level domains a bare address (no `https://`) is read under: the common ones, and those scams favour. */
const TLDS =
  "com|net|org|io|app|co|me|ly|gg|xyz|info|biz|link|click|top|site|online|shop|store|live|life|world|today|news|club|vip|win|bid|loan|work|fun|icu|cyou|buzz|rest|cam|mobi|pro|ai|dev|page|web|ru|cn|tk|ml|ga|cf|gq|to|cc|us|uk|de|in|su|ws|pw|tv|nu|cx|sh|so|st";

/**
 * Whether text sends people off the site: a web address, a markdown link to
 * one, or a bare domain. A short link is served from cozytopia.app, so one
 * carrying "verify your account at …" would borrow its name. Cozytopia's own
 * addresses are fine, but only when the host is exactly Cozytopia's
 * (cozytopia.app.evil.com and cozytopia.app@evil.com are someone else's). An
 * email address isn't a link, and a bare domain is read only in lower case,
 * so "Happy New Year.To all of you" stays a sentence.
 */
export function hasOutsideLink(text: string): boolean {
  // Addresses with a scheme: off the site unless the host (everything up to the path) is Cozytopia's.
  for (const m of text.matchAll(/\b(?:https?|ftp):\/\/([^\s/?#)\]]*)/gi)) if (!OWN_HOSTS.has(m[1]!.toLowerCase())) return true;
  const t = text
    .replace(/\bhttps?:\/\/(?:www\.)?cozytopia\.app(?:[/?#][^\s)\]]*)?/gi, " ")
    // Cozytopia's own bare address, when nothing joins on after it (".evil.com", "@evil.com", "-help.com").
    .replace(/\b(?:www\.)?cozytopia\.app(?![\w@-]|\.\w)(?:\/[^\s)\]]*)?/gi, " ")
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, " ");
  if (/\bwww\.|\]\(\s*[^)\s]+\)/i.test(t)) return true;
  return new RegExp(`(?:^|[^\\w.@-])[a-z0-9-]+(?:\\.[a-z0-9-]+)*\\.(?:${TLDS})(?![\\w-])`).test(t);
}
