// Small statistics helpers for the evaluations (judge benchmark, QA oracle). No dependencies.
// Seeded so that reported intervals are reproducible.

export function rng(seed = 42): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const mean = (xs: number[]) => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN;

function quantile(sorted: number[], q: number): number {
  const i = (sorted.length - 1) * q;
  const lo = Math.floor(i), hi = Math.ceil(i);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
}

/**
 * Percentile bootstrap CI over clusters (e.g. transcripts), so correlated decisions within one transcript are
 * resampled together. `stat` receives the resampled clusters.
 */
export function bootstrapCI<T>(clusters: T[], stat: (sample: T[]) => number, iterations = 2000, seed = 42, level = 0.95) {
  const random = rng(seed);
  const values: number[] = [];
  for (let i = 0; i < iterations; i++) {
    const sample = Array.from({ length: clusters.length }, () => clusters[Math.floor(random() * clusters.length)]);
    const value = stat(sample);
    if (Number.isFinite(value)) values.push(value);
  }
  values.sort((a, b) => a - b);
  const alpha = (1 - level) / 2;
  return { estimate: stat(clusters), low: quantile(values, alpha), high: quantile(values, 1 - alpha) };
}

/** Wilson score interval for a proportion. */
export function wilson(successes: number, n: number, z = 1.96) {
  if (!n) return { p: NaN, low: NaN, high: NaN };
  const p = successes / n;
  const denom = 1 + z * z / n;
  const centre = (p + z * z / (2 * n)) / denom;
  const half = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / denom;
  return { p, low: Math.max(0, centre - half), high: Math.min(1, centre + half) };
}

function logChoose(n: number, k: number): number {
  let s = 0;
  for (let i = 1; i <= k; i++) s += Math.log(n - k + i) - Math.log(i);
  return s;
}

/**
 * Exact two-sided McNemar test on paired binary outcomes.
 * b = A correct & B wrong, c = A wrong & B correct. Returns the p-value.
 */
export function mcnemarExact(b: number, c: number): number {
  const n = b + c;
  if (n === 0) return 1;
  const k = Math.min(b, c);
  let tail = 0;
  for (let i = 0; i <= k; i++) tail += Math.exp(logChoose(n, i) - n * Math.LN2);
  return Math.min(1, 2 * tail);
}

/** Paired comparison of two raters' correctness on the same items. */
export function pairedCorrectness(a: boolean[], b: boolean[]) {
  if (a.length !== b.length) throw new Error('pairedCorrectness: arrays differ in length');
  let onlyA = 0, onlyB = 0, both = 0, neither = 0;
  a.forEach((x, i) => {
    if (x && b[i]) both++; else if (x) onlyA++; else if (b[i]) onlyB++; else neither++;
  });
  return { both, onlyA, onlyB, neither, p: mcnemarExact(onlyA, onlyB) };
}

/** Cohen's kappa for two label sequences over any categorical labels (e.g. true/false/null as strings). */
export function cohenKappa(x: string[], y: string[]): number {
  if (x.length !== y.length || !x.length) return NaN;
  const labels = [...new Set([...x, ...y])];
  const n = x.length;
  const observed = x.filter((v, i) => v === y[i]).length / n;
  const expected = labels.reduce((sum, label) =>
    sum + (x.filter(v => v === label).length / n) * (y.filter(v => v === label).length / n), 0);
  return expected === 1 ? 1 : (observed - expected) / (1 - expected);
}

/** Fleiss' kappa for agreement of R repeated runs (raters) over N items with categorical labels. */
export function fleissKappa(runs: string[][]): number {
  const R = runs.length;
  const N = runs[0]?.length ?? 0;
  if (R < 2 || !N) return NaN;
  const labels = [...new Set(runs.flat())];
  let pBar = 0;
  const pj = new Map(labels.map(label => [label, 0]));
  for (let i = 0; i < N; i++) {
    let agree = 0;
    for (const label of labels) {
      const nij = runs.filter(run => run[i] === label).length;
      agree += nij * (nij - 1);
      pj.set(label, (pj.get(label) ?? 0) + nij);
    }
    pBar += agree / (R * (R - 1));
  }
  pBar /= N;
  const pe = [...pj.values()].reduce((sum, count) => sum + (count / (N * R)) ** 2, 0);
  return pe === 1 ? 1 : (pBar - pe) / (1 - pe);
}

export const pct = (x: number, digits = 1) => Number.isFinite(x) ? `${(x * 100).toFixed(digits)} %` : '–';
