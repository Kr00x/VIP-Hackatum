export const latencyLabel = 'speech end → voice start';

/** Linear interpolation between adjacent ordered round times, rounded to milliseconds. */
export function latencyStats(samples?: readonly number[]) {
  const sorted = samples?.filter(ms => Number.isFinite(ms) && ms >= 0).sort((a, b) => a - b);
  if (!sorted?.length) return;
  const percentile = (p: number) => {
    const index = (sorted.length - 1) * p;
    const low = sorted[Math.floor(index)];
    return Math.round(low + (sorted[Math.ceil(index)] - low) * (index % 1));
  };
  return { median: percentile(0.5), p95: percentile(0.95), count: sorted.length };
}
