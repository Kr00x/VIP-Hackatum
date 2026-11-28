// Webcam body-language tracking with MediaPipe Face Landmarker. Runs fully in the
// browser – the video never leaves the laptop. The signal logic lives in
// signals.js (pure, unit-tested); this file only handles camera + model.
import { FilesetResolver, FaceLandmarker } from '@mediapipe/tasks-vision';
import { SignalProcessor } from './signals.js';

const MODEL_LOCAL = '/models/face_landmarker.task';
const MODEL_CDN = 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/latest/face_landmarker.task';

export class Tracker {
  constructor({ video, onSignal, onEvent, onStatus } = {}) {
    this.video = video;
    this.onStatus = onStatus || (() => {});
    this.proc = new SignalProcessor({ onSignal, onEvent, onStatus: this.onStatus });
    this.running = false;
  }

  get debug() { return this.proc.debug; }
  get posture() { return this.proc.posture; }
  recalibrate() { this.proc.recalibrate(); }

  async start() {
    this.onStatus('Starting camera…');
    const stream = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480, facingMode: 'user' }, audio: false });
    this.stream = stream;
    this.video.srcObject = stream;
    this.video.muted = true;
    this.video.playsInline = true;
    await this.video.play();
    this.onStatus('Loading face tracking…');
    const fileset = await FilesetResolver.forVisionTasks('/vendor/mediapipe/wasm');
    let modelPath = MODEL_CDN;
    try { const r = await fetch(MODEL_LOCAL, { method: 'HEAD' }); if (r.ok) modelPath = MODEL_LOCAL; } catch { }
    const opts = (delegate) => ({
      baseOptions: { modelAssetPath: modelPath, delegate },
      runningMode: 'VIDEO', numFaces: 1,
      outputFaceBlendshapes: true, outputFacialTransformationMatrixes: false
    });
    try { this.face = await FaceLandmarker.createFromOptions(fileset, opts('GPU')); }
    catch (e) { console.warn('GPU delegate failed, using CPU', e); this.face = await FaceLandmarker.createFromOptions(fileset, opts('CPU')); }
    this.running = true;
    this.onStatus('Calibrating – look at the patient');
    this._loop();
  }

  stop() {
    this.running = false;
    this.stream?.getTracks().forEach(t => t.stop());
    try { this.face?.close(); } catch { }
  }

  _loop() {
    if (!this.running) return;
    const now = performance.now();
    if ((!this._last || now - this._last >= 66) && this.video.readyState >= 2) {
      const dt = now - (this._last || now);
      this._last = now;
      const d = this.proc.debug;
      d.fps = dt ? Math.round(0.8 * d.fps + 0.2 * (1000 / dt)) : 0;
      try { this.proc.process(this.face.detectForVideo(this.video, now), now); }
      catch (e) { console.warn('detect', e); }
    }
    requestAnimationFrame(() => this._loop());
  }
}
