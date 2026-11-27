import { CanvasTexture, SRGBColorSpace } from 'three';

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

export function createMonitor() {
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
    setHeartRate(value: number) {
      if (!Number.isFinite(value)) return;
      bpm = Math.max(20, Math.min(240, value));
      redrawIn = 0;
      update(0);
    },
  };
}
