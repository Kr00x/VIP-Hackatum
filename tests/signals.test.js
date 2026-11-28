import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SignalProcessor } from '../public/js/signals.js';

// Build a minimal fake FaceLandmarker result. Only the landmarks the processor uses
// are set: 1 nose, 10 forehead, 152 chin, 234/454 cheeks, 33/263 eye corners.
function face({ cx = 0.5, cy = 0.5, w = 0.25, yaw = 0, pitch = 0, smile = 0 } = {}) {
  const lm = new Array(478).fill(null).map(() => ({ x: cx, y: cy, z: 0 }));
  const h = w * 1.3;
  lm[234] = { x: cx - w / 2, y: cy, z: 0 };
  lm[454] = { x: cx + w / 2, y: cy, z: 0 };
  lm[10] = { x: cx, y: cy - h / 2, z: 0 };
  lm[152] = { x: cx, y: cy + h / 2, z: 0 };
  const eyesY = cy - h * 0.12;
  lm[33] = { x: cx - w * 0.2, y: eyesY, z: 0 };
  lm[263] = { x: cx + w * 0.2, y: eyesY, z: 0 };
  // yaw: nose offset sideways; pitch: nose offset vertically (degrees -> fraction)
  const nx = cx + Math.sin(yaw / 57.3) * w / 2;
  const ny = eyesY + (0.25 + pitch / 180) * h;
  lm[1] = { x: nx, y: ny, z: 0 };
  return {
    faceLandmarks: [lm],
    faceBlendshapes: [{ categories: [
      { categoryName: 'mouthSmileLeft', score: smile }, { categoryName: 'mouthSmileRight', score: smile },
      { categoryName: 'browDownLeft', score: 0 }, { categoryName: 'browDownRight', score: 0 }
    ] }]
  };
}
const noFace = { faceLandmarks: [], faceBlendshapes: [] };

function harness() {
  const signals = {};
  const events = [];
  const p = new SignalProcessor({ onSignal: (n, v) => { signals[n] = v; }, onEvent: (n, v) => events.push([n, v]) });
  let t = 0;
  const feed = (res, ms) => { for (let i = 0; i < ms; i += 66) { t += 66; p.process(res, t); } };
  return { p, signals, events, feed };
}

test('calibrates, then detects eye contact and turning away', () => {
  const { p, signals, events, feed } = harness();
  feed(face(), 3000);
  assert.ok(p.baseline, 'calibrated');
  assert.ok(events.some(e => e[0] === 'calibrated'));
  feed(face(), 1500);
  assert.equal(signals.eye_contact, true);
  feed(face({ yaw: 50 }), 2500);
  assert.equal(signals.eye_contact, false);
  assert.equal(signals.turned_away, true);
  feed(face(), 2000);
  assert.equal(signals.turned_away, false);
  assert.equal(signals.eye_contact, true);
});

test('looking down at notes counts as looking away', () => {
  const { signals, feed } = harness();
  feed(face(), 4000);
  feed(face({ pitch: 30 }), 2500);
  assert.equal(signals.looking_away, true);
  assert.equal(signals.eye_contact, false);
});

test('standing up (face moves up and gets smaller / leaves the frame) is detected', () => {
  const { p, events, feed } = harness();
  feed(face(), 4000);
  feed(face({ cy: 0.25, w: 0.16 }), 2000);
  assert.equal(p.posture, 'standing');
  feed(face(), 2000);
  feed(face({ w: 0.18 }), 2000); // leaning back (smaller face, same height) is not standing
  assert.equal(p.posture, 'seated');
  feed(face(), 2000);
  assert.equal(p.posture, 'seated');
  feed(face({ cy: 0.12, w: 0.2 }), 300);
  feed(noFace, 2000);
  assert.equal(p.posture, 'standing');
  assert.ok(events.filter(e => e[0] === 'posture').length >= 3);
});

test('a nod and a smile are reported as events', () => {
  const { events, feed } = harness();
  feed(face(), 4000);
  // nod: pitch goes down then back up within ~1 s
  for (const pitch of [0, 4, 9, 12, 9, 4, 0, 0]) feed(face({ pitch }), 132);
  assert.ok(events.some(e => e[0] === 'nod'), 'nod');
  feed(face({ smile: 0.8 }), 800);
  assert.ok(events.some(e => e[0] === 'smile'), 'smile');
});

test('leaning in is detected from face size', () => {
  const { signals, feed } = harness();
  feed(face(), 4000);
  feed(face({ w: 0.33 }), 2000);
  assert.equal(signals.leaning_in, true);
});

test('a camera with no face never penalises the student', () => {
  const { signals, feed } = harness();
  feed(noFace, 10000);
  assert.notEqual(signals.turned_away, true);
  feed(face(), 4000);
  feed(noFace, 12000);
  assert.equal(signals.turned_away, false, 'after 8 s without a face the camera is treated as lost');
});
