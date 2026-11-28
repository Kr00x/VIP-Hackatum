#!/usr/bin/env node
// Downloads the MediaPipe face model into public/models so the webcam tracking
// works without the Google CDN (useful on flaky venue Wi-Fi).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(__dirname, '../public/models');
const MODELS = {
  'face_landmarker.task': 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/latest/face_landmarker.task'
};

fs.mkdirSync(OUT, { recursive: true });
for (const [name, url] of Object.entries(MODELS)) {
  process.stdout.write(`Downloading ${name} … `);
  const r = await fetch(url);
  if (!r.ok) { console.log(`failed (${r.status})`); process.exitCode = 1; continue; }
  const buf = Buffer.from(await r.arrayBuffer());
  fs.writeFileSync(path.join(OUT, name), buf);
  console.log(`${(buf.length / 1e6).toFixed(1)} MB`);
}
