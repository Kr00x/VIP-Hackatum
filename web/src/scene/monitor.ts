import { CanvasTexture, SRGBColorSpace } from 'three';
import type { CaseFile } from '../../../shared/types';
import { GFX_BASE } from './gfx';

const ecg = [
  [0, 0], [0.13, 0], [0.19, 0.12], [0.24, 0], [0.33, 0],
  [0.37, -0.14], [0.40, 0.92], [0.44, -0.38], [0.49, 0],
  [0.60, 0], [0.69, 0.24], [0.79, 0], [1, 0],
];

function sample(phase: number): number {
  const next = ecg.findIndex(([x]) => x > phase);
  if (next < 1) return 0;
  const [x0, y0] = ecg[next - 1];
  const [x1, y1] = ecg[next];
  return y0 + (y1 - y0) * (phase - x0) / (x1 - x0);
}

export const legacyRestingHeartRate = 78;

function createBaseMonitor() {
  const canvas = document.createElement('canvas');
  canvas.width = 384;
  canvas.height = 224;
  const ctx = canvas.getContext('2d');
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  let bpm = 72;
  let phase = 0;
  let redrawIn = 0;

  function update(dt: number) {
    if (!ctx) return;
    const beatsPerSecond = bpm / 60;
    phase = (phase + dt / 1000 * beatsPerSecond) % 1;
    redrawIn -= dt;
    if (redrawIn > 0) return;
    redrawIn = 45;

    ctx.fillStyle = '#071b21';
    ctx.fillRect(0, 0, 384, 224);
    ctx.strokeStyle = '#1b3a3b';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 16; x <= 368; x += 16) {
      ctx.moveTo(x, 78);
      ctx.lineTo(x, 207);
    }
    for (let y = 80; y < 208; y += 16) {
      ctx.moveTo(16, y);
      ctx.lineTo(368, y);
    }
    ctx.stroke();

    ctx.strokeStyle = '#66f4b0';
    ctx.lineWidth = 3;
    ctx.beginPath();
    for (let x = 16; x <= 368; x += 1) {
      const beat = phase - (368 - x) / 112 * beatsPerSecond;
      const y = 148 - sample(beat - Math.floor(beat)) * 58;
      if (x === 16) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    ctx.fillStyle = '#8bacae';
    ctx.font = '22px monospace';
    ctx.fillText('ECG', 18, 44);
    ctx.fillText('BPM', 298, 48);
    ctx.fillStyle = '#8dffbf';
    ctx.font = 'bold 42px monospace';
    ctx.textAlign = 'right';
    ctx.fillText(String(Math.round(bpm)), 289, 51);
    ctx.textAlign = 'left';
    texture.needsUpdate = true;
  }

  update(0);

  return {
    texture,
    update,
    restingHeartRate: legacyRestingHeartRate,
    setHeartRate(value: number) {
      if (!Number.isFinite(value)) return;
      bpm = Math.max(20, Math.min(240, value));
      redrawIn = 0;
      update(0);
    },
  };
}

function caseVitals(c?: CaseFile) {
  const observations = [
    ...(c?.record.notes ?? []),
    ...(c?.exam.map(finding => finding.finding) ?? []),
    ...(c?.facts.map(fact => fact.text) ?? []),
    ...(c?.sourceChunks?.map(chunk => chunk.text) ?? []),
  ];
  const firstMatch = (pattern: RegExp) => {
    for (const observation of observations) {
      const match = observation.match(pattern);
      if (match) return match;
    }
  };
  const atrialFibrillation = c?.facts.some(fact => fact.id === 'atrial_fibrillation') ?? false;
  const pressure = firstMatch(/\b(?:blood pressure|BP)\s*(?:(?:was|of)\s+|:\s*)?(\d{2,3})\s*\/\s*(\d{2,3})\b/i);
  const pulse = firstMatch(/\b(?:heart rate|pulse)\s*(?:(?:was|of)\s+|:\s*)?(\d{2,3})\b/i);
  const saturation = firstMatch(/\b(?:SpO2|oxygen saturation)\s*(?:(?:was|of)\s+|:\s*)?(\d{2,3})\s*%/i);
  const respirations = firstMatch(/\b(?:respiratory rate|respirations)\s*(?:(?:was|of)\s+|:\s*)?(\d{1,2})\b/i);
  const reportedRate = Number(pulse?.[1]);
  return {
    atrialFibrillation,
    hasReportedRate: reportedRate >= 20 && reportedRate <= 240,
    heartRate: reportedRate >= 20 && reportedRate <= 240 ? reportedRate : atrialFibrillation ? 86 : legacyRestingHeartRate,
    pressure: pressure ? pressure[1] + '/' + pressure[2] : '—',
    oxygen: saturation?.[1] ?? '—',
    respirations: respirations?.[1] ?? '—',
  };
}

// Intervals are relative to the average RR interval. The mean multiplier is 1.
const irregularIntervals = [0.76, 1.22, 0.86, 1.35, 0.68, 1.17, 0.97, 0.79, 1.24, 0.96];
const qrsAndT = [
  [-0.038, 0], [-0.019, -0.13], [0, 1], [0.024, -0.34], [0.054, 0],
  [0.140, 0], [0.203, 0.23], [0.278, 0],
];
const pWave = [[-0.169, 0], [-0.127, 0.125], [-0.093, 0]];
const pleth = [[0.115, 0], [0.19, 0.95], [0.26, 0.63], [0.31, 0.38], [0.35, 0.46], [0.47, 0]];

function amplitude(shape: number[][], time: number) {
  const next = shape.findIndex(([at]) => at > time);
  if (next < 1) return 0;
  const [a, y0] = shape[next - 1];
  const [b, y1] = shape[next];
  return y0 + (y1 - y0) * (time - a) / (b - a);
}

export function createMonitor(c?: CaseFile) {
  if (GFX_BASE) return createBaseMonitor();

  const vitals = caseVitals(c);
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 304;
  const ctx = canvas.getContext('2d');
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  const green = '#82fab2';
  const cyan = '#63ddf4';
  const stripSeconds = 4.75;
  let heartRate = vitals.heartRate;
  let time = 0;
  let redrawIn = 0;
  let interval = 0;
  const beats = [-stripSeconds - 3.5];

  function update(dt: number) {
    if (!ctx) return;
    time += dt / 1000;
    redrawIn -= dt;
    if (redrawIn > 0) return;
    redrawIn = 45;
    while (beats[beats.length - 1] < time + 0.25) {
      const multiplier = vitals.atrialFibrillation ? irregularIntervals[interval++ % irregularIntervals.length] : 1;
      beats.push(beats[beats.length - 1] + 60 / heartRate * multiplier);
    }
    const begin = time - stripSeconds;
    while (beats[1] < begin - 0.5) beats.shift();

    ctx.fillStyle = '#08161c';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = '#243b46';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 16; x < 352; x += 16) {
      ctx.moveTo(x, 42);
      ctx.lineTo(x, 269);
    }
    for (let y = 45; y <= 269; y += 16) {
      ctx.moveTo(10, y);
      ctx.lineTo(352, y);
    }
    ctx.moveTo(360, 12);
    ctx.lineTo(360, 292);
    ctx.stroke();

    ctx.lineJoin = 'round';
    ctx.lineWidth = 2.5;
    const traceX = 12;
    const traceWidth = 338;
    for (const isEcg of [true, false]) {
      if (!isEcg && vitals.oxygen === '—') continue;
      ctx.strokeStyle = isEcg ? green : cyan;
      ctx.beginPath();
      let index = 0;
      for (let x = 0; x <= traceWidth; x++) {
        const at = begin + x / traceWidth * stripSeconds;
        while (beats[index + 1] <= at) index++;
        const sinceBeat = at - beats[index];
        const untilBeat = at - beats[index + 1];
        const baseline = vitals.atrialFibrillation
          ? 0.034 * Math.sin(at * 40 + Math.sin(at * 6)) + 0.02 * Math.sin(at * 53)
          : amplitude(pWave, untilBeat);
        const value = isEcg
          ? 117 - (amplitude(qrsAndT, sinceBeat) + amplitude(qrsAndT, untilBeat) + baseline) * 64
          : 264 - amplitude(pleth, sinceBeat) * 62;
        if (x === 0) ctx.moveTo(traceX, value);
        else ctx.lineTo(traceX + x, value);
      }
      ctx.stroke();
    }

    ctx.font = 'bold 20px monospace';
    ctx.fillStyle = green;
    ctx.fillText('ECG II · SIM', 12, 29);
    ctx.fillStyle = cyan;
    ctx.fillText('PLETH', 12, 191);

    function vital(label: string, value: string, top: number, color: string, size: number) {
      if (!ctx) return;
      ctx.fillStyle = color;
      ctx.font = 'bold 18px monospace';
      ctx.fillText(label, 372, top);
      ctx.font = 'bold ' + size + 'px monospace';
      ctx.fillText(value, 372, top + 42, 135);
    }
    vital('HR  bpm', vitals.hasReportedRate ? String(Math.round(heartRate)) : '—', 27, green, 47);
    vital('SpO2  %', String(vitals.oxygen), 101, cyan, 47);
    vital('NIBP mmHg', vitals.pressure, 175, '#f2f6f8', 39);
    vital('RESP /min', String(vitals.respirations), 249, '#f5d98b', 43);
    texture.needsUpdate = true;
  }

  update(0);
  return {
    texture,
    update,
    restingHeartRate: vitals.heartRate,
    setHeartRate(value: number) {
      if (!Number.isFinite(value)) return;
      heartRate = Math.max(20, Math.min(240, value));
      redrawIn = 0;
      update(0);
    },
  };
}
