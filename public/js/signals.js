// Pure body-language signal logic (no MediaPipe, no DOM) – unit-testable.
// Input: MediaPipe FaceLandmarker results (landmarks + blendshapes) per frame.
// Output: debounced boolean signals + discrete events via callbacks.

// Debounced boolean: only flips after the new value has been stable for holdMs.
class Debounced {
  constructor(name, holdOnMs, holdOffMs, cb) {
    this.name = name; this.holdOn = holdOnMs; this.holdOff = holdOffMs ?? holdOnMs;
    this.value = false; this.cand = false; this.since = 0; this.cb = cb;
  }
  feed(v, t) {
    if (v !== this.cand) { this.cand = v; this.since = t; }
    const hold = v ? this.holdOn : this.holdOff;
    if (this.cand !== this.value && t - this.since >= hold) {
      this.value = this.cand;
      this.cb(this.name, this.value);
    }
  }
}

export const median = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };

export class SignalProcessor {
  constructor({ onSignal, onEvent, onStatus } = {}) {
    this.onSignal = onSignal || (() => {});
    this.onEvent = onEvent || (() => {});
    this.onStatus = onStatus || (() => {});
    this.baseline = null;
    this._calib = [];
    this.debug = { fps: 0, yaw: 0, pitch: 0, fw: 0, cy: 0, face: false, posture: 'unknown' };
    this._pitchHist = [];
    this._smileSince = 0;
    this._lastNod = 0;
    const sig = (n, on, off) => new Debounced(n, on, off, (name, v) => this.onSignal(name, v));
    this.s = {
      face_present: sig('face_present', 600, 1200),
      eye_contact: sig('eye_contact', 1000, 1200),
      looking_away: sig('looking_away', 1500, 800),
      turned_away: sig('turned_away', 1500, 800),
      leaning_in: sig('leaning_in', 1500, 1500),
      frown: sig('frown', 1200, 800),
      far: sig('far', 2000, 2000)
    };
    this._posture = 'unknown';
    this._postureCand = 'unknown';
    this._postureSince = 0;
  }

  recalibrate() { this.baseline = null; this._calib = []; this.onStatus('Calibrating – look at the patient'); }
  get posture() { return this._posture; }
  process(res, t) {
    const lm = res?.faceLandmarks?.[0];
    const face = Boolean(lm);
    this.debug.face = face;
    this.s.face_present.feed(face, t);
    if (!face) {
      // Leaving the frame upwards usually means the student stood up.
      if (this._lastCy !== undefined && this._lastCy < 0.3) this._feedPosture('standing', t);
      // No face for a long time (or never) = camera problem / user away, not rudeness
      const recentlySeen = this._lastFaceT && t - this._lastFaceT < 8000;
      this.s.turned_away.feed(Boolean(this.baseline && recentlySeen), t);
      this.s.eye_contact.feed(false, t);
      this.s.looking_away.feed(false, t);
      return;
    }
    this._lastFaceT = t;
    const L = (i) => lm[i];
    const left = L(234), right = L(454), nose = L(1), top = L(10), chin = L(152);
    const fw = Math.hypot(right.x - left.x, right.y - left.y);
    const fh = Math.hypot(chin.x - top.x, chin.y - top.y);
    const midX = (left.x + right.x) / 2;
    const cy = (top.y + chin.y) / 2;
    const eyesY = (L(33).y + L(263).y) / 2;
    const yaw = Math.asin(Math.max(-1, Math.min(1, 2 * (nose.x - midX) / fw))) * 57.3;
    const pitch = ((nose.y - eyesY) / fh - 0.25) * 180;
    this._lastCy = cy;
    Object.assign(this.debug, { yaw: Math.round(yaw), pitch: Math.round(pitch), fw: +fw.toFixed(3), cy: +cy.toFixed(2) });

    // Blendshapes
    const bs = {};
    for (const c of res.faceBlendshapes?.[0]?.categories || []) bs[c.categoryName] = c.score;

    // Calibration: first ~2.5 s with a face
    if (!this.baseline) {
      this._calib.push({ yaw, pitch, fw, cy });
      if (this._calib.length >= 35) {
        this.baseline = {
          yaw: median(this._calib.map(c => c.yaw)), pitch: median(this._calib.map(c => c.pitch)),
          fw: median(this._calib.map(c => c.fw)), cy: median(this._calib.map(c => c.cy))
        };
        this.onStatus('Tracking');
        this.onEvent('calibrated', this.baseline);
      }
      return;
    }
    const b = this.baseline;
    const dyaw = yaw - b.yaw, dpitch = pitch - b.pitch;
    this.debug.dyaw = Math.round(dyaw); this.debug.dpitch = Math.round(dpitch);
    this.s.turned_away.feed(Math.abs(dyaw) > 40, t);
    this.s.eye_contact.feed(Math.abs(dyaw) < 14 && Math.abs(dpitch) < 14, t);
    this.s.looking_away.feed(Math.abs(dyaw) > 22 || Math.abs(dpitch) > 20, t);
    this.s.leaning_in.feed(fw > b.fw * 1.22, t);
    this.s.far.feed(fw < 0.09, t);
    this.s.frown.feed(((bs.browDownLeft || 0) + (bs.browDownRight || 0)) / 2 > 0.5, t);

    // Posture (assumes the student was seated during calibration)
    if (cy < b.cy - 0.16 && fw < b.fw * 0.85) this._feedPosture('standing', t);
    else if (Math.abs(cy - b.cy) < 0.12 && fw > b.fw * 0.8) this._feedPosture('seated', t);

    // Smile event
    const smile = ((bs.mouthSmileLeft || 0) + (bs.mouthSmileRight || 0)) / 2;
    if (smile > 0.55) {
      if (!this._smileSince) this._smileSince = t;
      if (t - this._smileSince > 400) { this.onEvent('smile'); this._smileSince = t + 5000; }
    } else this._smileSince = 0;

    // Nod: a down–up pitch movement of > 6° within ~1.2 s
    this._pitchHist.push({ t, p: dpitch });
    while (this._pitchHist.length && t - this._pitchHist[0].t > 1200) this._pitchHist.shift();
    if (t - this._lastNod > 1500 && this._pitchHist.length > 6) {
      const ps = this._pitchHist.map(x => x.p);
      const maxI = ps.indexOf(Math.max(...ps));
      const amp = Math.max(...ps) - Math.min(...ps);
      if (amp > 6 && maxI > 1 && maxI < ps.length - 2 && ps[0] < ps[maxI] - 3 && ps[ps.length - 1] < ps[maxI] - 3 && Math.abs(dyaw) < 15) {
        this._lastNod = t;
        this.onEvent('nod');
      }
    }
  }

  _feedPosture(p, t) {
    if (p !== this._postureCand) { this._postureCand = p; this._postureSince = t; }
    if (this._postureCand !== this._posture && t - this._postureSince > 1200) {
      this._posture = this._postureCand;
      this.debug.posture = this._posture;
      this.onEvent('posture', this._posture);
    }
  }
}
