/**
 * Jaro-Winkler similarity, in [0, 1]: 1 for the same string, higher when the
 * two share their first few letters. Forgiving of a dropped, doubled or swapped
 * letter ("mara" is 0.89 like "marrakech"), so a typo still finds a place.
 */
export function jaroWinkler(a: string, b: string): number {
  if (a === b) return 1;
  if (!a.length || !b.length) return 0;
  const window = Math.max(0, Math.floor(Math.max(a.length, b.length) / 2) - 1);
  const aHit = new Array<boolean>(a.length).fill(false);
  const bHit = new Array<boolean>(b.length).fill(false);
  let matches = 0;
  for (let i = 0; i < a.length; i++) {
    const lo = Math.max(0, i - window);
    const hi = Math.min(b.length - 1, i + window);
    for (let j = lo; j <= hi; j++) {
      if (bHit[j] || a[i] !== b[j]) continue;
      aHit[i] = bHit[j] = true;
      matches++;
      break;
    }
  }
  if (matches === 0) return 0;
  // Matched letters that come in a different order, halved.
  let k = 0;
  let outOfOrder = 0;
  for (let i = 0; i < a.length; i++) {
    if (!aHit[i]) continue;
    while (!bHit[k]) k++;
    if (a[i] !== b[k]) outOfOrder++;
    k++;
  }
  const m = matches;
  const jaro = (m / a.length + m / b.length + (m - outOfOrder / 2) / m) / 3;
  // Winkler's boost for a shared start, up to four letters.
  let prefix = 0;
  while (prefix < Math.min(4, a.length, b.length) && a[prefix] === b[prefix]) prefix++;
  return jaro + prefix * 0.1 * (1 - jaro);
}
