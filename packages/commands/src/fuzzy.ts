// Small fuzzy matcher for app names and to-do titles.

export function norm(s: string): string {
  return s.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  const dp = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j];
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[b.length];
}

/** Score 0..1 of how well `query` matches `candidate`. */
export function score(query: string, candidate: string): number {
  const q = norm(query);
  const c = norm(candidate);
  if (!q || !c) return 0;
  if (q === c) return 1;
  if (c.startsWith(q + ' ') || c.startsWith(q)) return 0.92 - Math.min(0.2, (c.length - q.length) / 100);
  const cWords = c.split(' ');
  if (cWords.includes(q)) return 0.85;
  if (c.includes(q)) return 0.75;
  const qWords = q.split(' ');
  const overlap = qWords.filter((w) => cWords.some((cw) => cw === w || (w.length > 3 && cw.startsWith(w)))).length / qWords.length;
  const lev = 1 - levenshtein(q, c) / Math.max(q.length, c.length);
  return Math.max(overlap * 0.8, lev * 0.9);
}

export function bestMatch<T>(query: string, items: T[], key: (t: T) => string, threshold = 0.6): T | null {
  let best: T | null = null;
  let bestScore = threshold;
  for (const it of items) {
    const s = score(query, key(it));
    if (s > bestScore) {
      best = it;
      bestScore = s;
    }
  }
  return best;
}
