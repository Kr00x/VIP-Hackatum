// Trust model: a single 0–100 value with a full history for the report.
// Nonverbal behaviour changes it continuously (per second), verbal behaviour in steps.

export const TRUST_BANDS = [
  { id: 'low', max: 40, label: 'Guarded' },
  { id: 'medium', max: 65, label: 'Opening up' },
  { id: 'high', max: 101, label: 'Trusting' }
];

export function trustBand(v) {
  return TRUST_BANDS.find(b => v < b.max) || TRUST_BANDS[TRUST_BANDS.length - 1];
}

export class TrustModel {
  constructor(start = 40, { min = 5, max = 100 } = {}) {
    this.value = start;
    this.min = min;
    this.max = max;
    this.history = [{ t: 0, v: start, reason: 'start' }];
    this.events = []; // discrete changes with reasons (for the report)
    this._lastSample = 0;
  }

  band() { return trustBand(this.value); }

  // Discrete change (verbal behaviour, cue picked up, ...)
  apply(delta, reason, t, code = null) {
    if (!delta) return 0;
    const before = this.value;
    this.value = Math.max(this.min, Math.min(this.max, this.value + delta));
    const real = this.value - before;
    this.events.push({ t, delta: round1(real), reason, code });
    this.history.push({ t, v: round1(this.value), reason });
    return real;
  }

  // Continuous change (nonverbal). rate = points per second. ceiling/floor limit
  // how far nonverbal behaviour alone can move trust.
  drift(rate, dtMs, t, { ceiling = 100, floor = 0 } = {}) {
    if (!rate || !dtMs) return 0;
    const before = this.value;
    let next = this.value + rate * dtMs / 1000;
    if (rate > 0) next = Math.min(next, Math.max(before, ceiling));
    if (rate < 0) next = Math.max(next, Math.min(before, floor));
    this.value = Math.max(this.min, Math.min(this.max, next));
    if (t - this._lastSample >= 1000) {
      this.history.push({ t, v: round1(this.value) });
      this._lastSample = t;
    }
    return this.value - before;
  }
}

export function round1(x) { return Math.round(x * 10) / 10; }
