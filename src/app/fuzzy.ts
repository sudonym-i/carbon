/** Fuzzy matching for the quick switcher and the command palette. */

export interface Match {
  /** Indices of the matched characters. */
  hits: number[];
  /** Higher is better; only comparable for the same query. */
  score: number;
}

const isWordStart = (s: string, i: number) => i === 0 || !/[\p{L}\p{N}]/u.test(s[i - 1]);

/** Match `q`'s characters in order, anywhere in `s`; null if they are not all there. */
export function fuzzy(q: string, s: string): Match | null {
  q = q.toLowerCase();
  s = s.toLowerCase();
  if (!q) return { hits: [], score: 0 };
  // The query as typed beats the same letters scattered about; best at the start of a word.
  let at = s.indexOf(q);
  if (at >= 0) {
    for (let i = at; i >= 0; i = s.indexOf(q, i + 1)) {
      if (!isWordStart(s, i)) continue;
      at = i;
      break;
    }
    const score = s === q ? 400 : at === 0 ? 300 : isWordStart(s, at) ? 200 : 100;
    return { hits: Array.from(q, (_, i) => at + i), score: score - s.length / 1000 };
  }
  const hits: number[] = [];
  let score = 0;
  for (let i = 0, j = 0; i < s.length && j < q.length; i++) {
    if (s[i] !== q[j]) continue;
    if (isWordStart(s, i)) score += 3;
    else if (hits.at(-1) === i - 1) score += 1;
    hits.push(i);
    j++;
  }
  if (hits.length < q.length) return null;
  return { hits, score: Math.min(90, (30 * score) / q.length) - s.length / 1000 };
}

/**
 * The items that match, best first; equally good ones keep their order. An
 * item's earlier texts (a note's name) count for more than later ones (its path).
 */
export function rank<T>(items: T[], q: string, texts: (item: T) => string[]): T[] {
  if (!q) return items;
  const found: { item: T; score: number }[] = [];
  for (const item of items) {
    let best = -Infinity;
    texts(item).forEach((text, i) => {
      const m = fuzzy(q, text);
      if (m) best = Math.max(best, m.score - i * 50);
    });
    if (best > -Infinity) found.push({ item, score: best });
  }
  return found.sort((a, b) => b.score - a.score).map((f) => f.item);
}
