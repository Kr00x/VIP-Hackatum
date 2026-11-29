import { FilesetResolver } from '@mediapipe/tasks-vision';
import type { NonverbalState, Setting } from '../../../shared/types';
import { bus } from '../bus';
import { createFaceTracker, loadFace } from './face';
import { createKeyboard } from './keyboard';
import { loadPose, readPose } from './pose';
import { createPreview } from './preview';
import { createModeTracker, createSignalTracker, emptyState, trackingMode } from './signals';
import { visionThresholds as config } from './thresholds';
import { modelAssets, preferLocal, wasmSource } from './assets';

export interface VisionController {
  start(opts: { source: 'camera' | 'video' | 'keyboard'; videoUrl?: string; preview?: HTMLElement }): Promise<void>;
  setSetting(setting: Setting): void;
  stop(): void;
}

type FaceReading = ReturnType<ReturnType<typeof createFaceTracker>['sample']>;
type PoseReading = ReturnType<typeof readPose>;

function stopStream(stream: MediaStream) {
  for (const track of stream.getTracks()) track.stop();
}

function closeModel(model: { close(): void } | undefined) {
  try {
    model?.close();
  } catch (error) {
    console.warn('[vision] Could not close a MediaPipe model', error);
  }
}

function createSession(opts: Parameters<VisionController['start']>[0], getSetting: () => Setting) {
  let source = opts.source;
  let stopped = false;
  let frameId = 0;
  let video: HTMLVideoElement | undefined;
  let stream: MediaStream | undefined;
  let preview: ReturnType<typeof createPreview> | undefined;
  let faceModel: Awaited<ReturnType<typeof loadFace>> | undefined;
  let poseModel: Awaited<ReturnType<typeof loadPose>> | undefined;
  const faceTracker = createFaceTracker();
  const mode = createModeTracker();
  const signals = createSignalTracker();
  let face: FaceReading;
  let pose: PoseReading;
  let detectFace = true;
  let lastFrameTime: number | undefined;
  let lastDetection = -Infinity;
  let nextDetection = 0;
  let lastFace = -Infinity;
  let lastPose = -Infinity;
  let lastEmit = -Infinity;
  let lastTick: number | undefined;
  let lastState = emptyState(Date.now(), source);

  function nod(t: number) {
    bus.emit('nonverbal:signal', { t, signal: 'nod', on: true });
  }

  const keyboard = createKeyboard({
    readState: () => keyboard.apply(lastState, getSetting()),
    nod: () => nod(Date.now()),
    togglePreview: () => preview?.toggle(),
  });

  function cleanupMedia() {
    closeModel(faceModel);
    closeModel(poseModel);
    faceModel = poseModel = undefined;
    face = pose = undefined;
    faceTracker.reset();
    preview?.dispose();
    preview = undefined;
    if (stream) stopStream(stream);
    stream = undefined;
    if (video) {
      video.removeEventListener('error', videoError);
      video.pause();
      video.srcObject = null;
      video.removeAttribute('src');
      video.load();
      video = undefined;
    }
  }

  function fallback(error: unknown) {
    if (stopped || source === 'keyboard') return;
    source = 'keyboard';
    cleanupMedia();
    lastState = emptyState(Date.now(), source);
    console.warn('[vision] Using keyboard simulation', error);
    bus.emit('error', { message: 'Vision is unavailable. Keyboard simulation is active (keys 1–9).' });
  }

  function videoError() {
    fallback(video?.error);
  }

  async function withCpuFallback<T extends { close(): void }>(load: (delegate: 'GPU' | 'CPU') => Promise<T>) {
    try {
      return await load('GPU');
    } catch (error) {
      if (stopped || source === 'keyboard') return;
      console.warn('[vision] MediaPipe GPU initialization failed, retrying on CPU', error);
      return load('CPU');
    }
  }

  async function startMedia() {
    if (source === 'keyboard') return;
    try {
      const element = document.createElement('video');
      video = element;
      element.muted = true;
      element.playsInline = true;
      element.loop = source === 'video';
      element.addEventListener('error', videoError);

      if (source === 'camera') {
        const camera = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { width: { ideal: 640 }, height: { ideal: 480 } },
        });
        if (video !== element) {
          stopStream(camera);
          return;
        }
        stream = camera;
        element.srcObject = stream;
      } else {
        if (!opts.videoUrl) throw new Error('A video URL is required for recorded vision.');
        element.crossOrigin = 'anonymous';
        element.src = opts.videoUrl;
      }

      if (opts.preview) preview = createPreview(opts.preview);
      await element.play();
      if (video !== element) return;

      const wasm = await FilesetResolver.forVisionTasks(wasmSource);
      const [loader, binary, facePath, posePath] = await Promise.all([
        preferLocal(wasm.wasmLoaderPath), preferLocal(wasm.wasmBinaryPath),
        preferLocal(modelAssets.face), preferLocal(modelAssets.pose),
      ]);
      wasm.wasmLoaderPath = loader;
      wasm.wasmBinaryPath = binary;
      if (video !== element) return;
      const loadedFace = await withCpuFallback((delegate) => loadFace(wasm, delegate, facePath));
      if (video !== element) {
        closeModel(loadedFace);
        return;
      }
      faceModel = loadedFace;

      const loadedPose = await withCpuFallback((delegate) => loadPose(wasm, delegate, posePath));
      if (video !== element) {
        closeModel(loadedPose);
        return;
      }
      poseModel = loadedPose;
    } catch (error) {
      fallback(error);
    }
  }

  function detect(now: number): boolean {
    if (!video || !faceModel || !poseModel || now < nextDetection
      || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || !video.videoWidth || !video.videoHeight
      || video.currentTime === lastFrameTime) return false;
    const interval = config.timing.detectionMs;
    nextDetection = lastDetection === -Infinity || now - nextDetection >= interval
      ? now + interval : nextDetection + interval;
    lastDetection = now;
    lastFrameTime = video.currentTime;

    // Both models keep sampling so the current framing can move in either direction.
    let nodded = false;
    if (detectFace) {
      face = faceTracker.sample(faceModel.detectForVideo(video, now), now);
      lastFace = now;
      nodded = face?.nod ?? false;
    } else {
      const aspect = video.videoWidth / video.videoHeight;
      const previousZone = now - lastPose <= config.timing.staleMs ? pose?.zone : undefined;
      pose = readPose(poseModel.detectForVideo(video, now).landmarks[0], aspect, previousZone ?? 'unknown');
      lastPose = now;
    }
    detectFace = !detectFace;
    return nodded;
  }

  function liveState(t: number, setting: Setting, now: number): NonverbalState {
    const state = emptyState(t, source);
    if (source === 'keyboard') return state;
    const head = now - lastFace <= config.timing.staleMs ? face : undefined;
    const body = now - lastPose <= config.timing.staleMs ? pose : undefined;
    mode.update(trackingMode(mode.value, setting, head?.height, !!body, body?.fullBody ?? false), now);
    state.mode = mode.value;
    state.faceVisible = !!head;

    if (state.mode === 'near' && head) {
      const { eyeContact, smile, frown, leaningIn, turnedAway } = head;
      Object.assign(state, { eyeContact, smile, frown, leaningIn, turnedAway });
    } else if (state.mode === 'far' && body) {
      const { zone, posture, turnedAway, armsCrossed, eyeContact } = body;
      Object.assign(state, { zone, posture, turnedAway, armsCrossed, eyeContact });
    }

    const nose = state.mode === 'far' ? body?.nose ?? head?.nose : head?.nose ?? body?.nose;
    if (nose) {
      const depth = (size: number, far: number, near: number) => 1 - Math.min(1, Math.max(0, (size - far) / (near - far)));
      const z = state.mode === 'far' && body?.span
        ? depth(body.span, config.pose.distantWidth, config.pose.closeWidth)
        : head ? depth(head.height, config.face.distantHeight, config.face.closeHeight) : 1;
      state.head = {
        x: Math.min(1, Math.max(-1, 2 * nose.x - 1)),
        y: Math.min(1, Math.max(-1, 2 * nose.y - 1)),
        z,
      };
    }
    return state;
  }

  function tick(now: number) {
    frameId = requestAnimationFrame(tick);
    // A suspended tab cannot confirm that readings held while frames were paused.
    const resumed = lastTick !== undefined && now - lastTick > config.timing.staleMs;
    if (resumed) mode.resetPending();
    lastTick = now;
    let nodded = false;
    try {
      nodded = detect(now);
      if (video && preview && (now === lastDetection || now - lastEmit >= config.timing.stateMs)) {
        preview.draw(video, now - lastFace <= config.timing.staleMs ? face?.points : undefined,
          now - lastPose <= config.timing.staleMs ? pose?.points : undefined);
      }
    } catch (error) {
      fallback(error);
    }
    if (stopped) return;

    const setting = getSetting();
    const t = Date.now();
    lastState = liveState(t, setting, now);
    const state = keyboard.apply(lastState, setting);
    const changes = signals(state, setting, now, resumed);
    if (now - lastEmit >= config.timing.stateMs) {
      lastEmit = now;
      bus.emit('nonverbal:state', state);
    }
    if (!stopped && nodded && state.mode === 'near' && state.source !== 'keyboard') nod(t);
    for (const change of changes) {
      if (stopped) break;
      bus.emit('nonverbal:signal', change);
    }
  }

  return {
    start() {
      frameId = requestAnimationFrame(tick);
      return startMedia();
    },
    stop() {
      stopped = true;
      cancelAnimationFrame(frameId);
      keyboard.dispose();
      cleanupMedia();
    },
  };
}

export function createVision(): VisionController {
  let setting: Setting = 'desk';
  let session: ReturnType<typeof createSession> | undefined;
  return {
    async start(opts) {
      session?.stop();
      session = createSession(opts, () => setting);
      await session.start();
    },
    setSetting(next) {
      setting = next;
    },
    stop() {
      session?.stop();
      session = undefined;
    },
  };
}
