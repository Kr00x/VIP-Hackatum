import { HeadAudio } from '@headaudio';
import { TalkingHead } from '@talkinghead';
import { MathUtils, Vector3 } from 'three';
import type { CaseFile, NonverbalState, PatientToolCall, Setting } from '../../../shared/types';
import { createPatient } from './patient';
import { createRoom } from './room';

export interface SceneController {
  init(container: HTMLElement): Promise<void>;
  loadCase(c: CaseFile, setting: Setting): Promise<void>;
  attachRemoteAudio(stream: MediaStream): void;
  applyTool(call: PatientToolCall): void;
  setViewer(state: NonverbalState): void;
  setSpeaking(speaking: boolean, text?: string): void;
  setHeartRate(bpm: number): void;
  freeze(on: boolean): void;
  dispose(): void;
}

const frames = {
  bed: { position: new Vector3(1.22, 1.53, 1.92), target: new Vector3(-0.17, 1.14, -0.13) },
  desk: { position: new Vector3(0.28, 1.27, 2.12), target: new Vector3(0, 0.96, 0) },
};
const clamp = (value: number, min: number, max: number) =>
  MathUtils.clamp(Number.isFinite(value) ? value : 0, min, max);
const report = (what: string, error: unknown) => console.warn('[scene] ' + what, error);

export function createScene(): SceneController {
  let container: HTMLElement | undefined;
  let surface: HTMLElement | undefined;
  let message: HTMLElement | undefined;
  let filter = '';
  let head: any;
  let patient: ReturnType<typeof createPatient> | undefined;
  let room: ReturnType<typeof createRoom> | undefined;
  let setting: Setting = 'desk';
  let frozen = false;
  let bpm = 72;
  let version = 0;
  let pending = Promise.resolve();
  let audio: HTMLAudioElement | undefined;
  let audioSource: MediaStreamAudioSourceNode | undefined;
  let lipSync: any;
  let lipSyncSetup: Promise<void> | undefined;
  let audioRevision = 0;
  let faceVisible = false;
  const viewer = new Vector3();
  const offset = new Vector3();
  const offsetTarget = new Vector3();
  const cameraTarget = new Vector3();
  let cameraHeight = 0;
  let gazeIn = 0;
  let lastFrame = 0;
  let gazeX: number | null = null;
  let gazeY: number | null = null;

  function status(text: string) {
    if (message) {
      message.textContent = text;
      message.hidden = !text;
    }
  }

  function updateCamera(dt: number) {
    if (!head || !surface) return;
    const frame = frames[setting];
    offsetTarget.set(viewer.x * 0.115, -viewer.y * 0.095, viewer.z * 0.065).clampLength(0, 0.15);
    offset.lerp(offsetTarget, Math.min(1, dt / 135));
    cameraHeight = MathUtils.lerp(cameraHeight, patient?.standing ? 0.25 : 0, Math.min(1, dt / 330));

    const camera = head.camera;
    camera.position.copy(frame.position).add(offset);
    camera.position.y += cameraHeight;
    cameraTarget.copy(frame.target);
    cameraTarget.y += cameraHeight;
    camera.lookAt(cameraTarget);
    head.controls.target.copy(cameraTarget);
    camera.updateMatrixWorld();

    // Widen the vertical field of view on narrow containers to keep the
    // shoulders and raised hands in the shot.
    const aspect = Math.max(0.01, surface.clientWidth / Math.max(1, surface.clientHeight));
    camera.aspect = aspect;
    camera.fov = Math.max(29, Math.min(54, MathUtils.radToDeg(2 * Math.atan(0.22 / aspect))));
    camera.updateProjectionMatrix();
  }

  function updateGaze(dt: number) {
    if (!patient || patient.departed || patient.moving || !surface) return;
    const rect = surface.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    const point = patient.gazeOverride() ?? (faceVisible ? viewer : undefined);
    const x = point ? rect.left + (0.5 + point.x * 0.44) * rect.width : null;
    const y = point ? rect.top + (0.36 + point.y * 0.34) * rect.height : null;
    gazeIn -= dt;
    const moved = Math.abs((x ?? 0) - (gazeX ?? 0)) > rect.width * 0.055
      || Math.abs((y ?? 0) - (gazeY ?? 0)) > rect.height * 0.055;
    if (gazeIn <= 0 || (moved && gazeIn < 1570) || (x === null) !== (gazeX === null)) {
      head.lookAt(x, y, 2100);
      gazeIn = 1800;
      gazeX = x;
      gazeY = y;
    }
  }

  function tick(frameDt: number) {
    // The vendor caps the update callback delta for pose stability. Use its
    // animation clock for the room so walking and cues keep time at low FPS.
    const clock: number = head.animClock;
    const dt = lastFrame ? Math.min(200, clock - lastFrame) : frameDt;
    lastFrame = clock;
    updateCamera(dt);
    if (audioSource && lipSync) {
      try {
        lipSync.update(frameDt);
      } catch (error) {
        const failed = lipSync;
        lipSync = undefined;
        head.audioSpeechGainNode.disconnect(failed);
        failed.disconnect();
        report('Lip-sync update failed', error);
      }
    }
    patient?.update(dt, !!audioSource && !!lipSync);
    updateGaze(dt);
    room?.monitor?.update(dt);
  }

  function resetAudio() {
    audioRevision++;
    audioSource?.disconnect();
    audioSource = undefined;
    if (audio) {
      audio.pause();
      audio.srcObject = null;
      audio = undefined;
    }
    if (head?.mtAvatar) {
      for (const [key, target] of Object.entries(head.mtAvatar)) {
        if (key.startsWith('viseme_')) Object.assign(target as object, { newvalue: 0, needsUpdate: true });
      }
    }
  }

  function setupLipSync() {
    if (!head) return;
    if (lipSyncSetup) return;
    const owner = head;
    lipSyncSetup = (async () => {
      let processor: any;
      try {
        await owner.audioCtx.audioWorklet.addModule('/headaudio/headworklet.min.mjs');
        if (owner !== head) return;
        processor = new HeadAudio(owner.audioCtx, { visemeMinMs: 120 });
        await processor.loadModel('/headaudio/model-en-mixed.bin');
        if (owner !== head) {
          processor.disconnect();
          return;
        }

        processor.onvalue = (key: string, value: number) => {
          const target = owner.mtAvatar[key];
          if (audioSource && target) Object.assign(target, { newvalue: value, needsUpdate: true });
        };
        processor.onstarted = () => {
          if (patient && !patient.moving && !patient.departed && !patient.gazeOverride()) {
            owner.speakWithHands();
            gazeIn = 0;
          }
        };
        owner.audioSpeechGainNode.connect(processor);
        lipSync = processor;
      } catch (error) {
        processor?.disconnect();
        report('Lip-sync initialization failed', error);
      }
    })();
  }

  function pauseHead() {
    if (!head) return;
    head.stop();
    cancelAnimationFrame(head._raf);
  }

  async function showCase(c: CaseFile, selected: Setting, revision: number) {
    if (revision !== version || !head) return;
    const owner = head;
    setting = selected;
    status('Loading patient…');
    patient?.clear();
    patient = undefined;
    resetAudio();
    room?.dispose();
    room = undefined;

    const { url, body } = c.patient.avatar;
    let loaded = false;
    const fallback = body === 'F' ? '/avatars/julia.glb' : '/avatars/david.glb';
    for (const avatar of new Set([url, fallback, '/avatars/mpfb.glb'])) {
      if (revision !== version) return;
      try {
        await owner.showAvatar({ url: avatar, body, avatarMood: c.patient.baselineMood }, null, () => {
          if (revision !== version) throw new Error('Patient load superseded');
        });
        loaded = true;
        break;
      } catch (error) {
        if (revision !== version) return;
        report('Avatar could not be loaded', error);
      }
    }
    if (revision !== version) return;

    head.cameraClock = null;
    head.setView('upper');
    head.cameraClock = null;
    head.controls.minDistance = 0.3;
    room = createRoom(setting);
    room.monitor?.setHeartRate(bpm);
    head.scene.add(room.group);
    head.scene.background = room.background;
    if (!loaded) head.scene.add(head.lightAmbient, head.lightDirect);

    if (loaded) patient = createPatient(head, c, setting);
    else if (head.armature) head.armature.visible = false;
    gazeIn = 0;
    lastFrame = 0;
    faceVisible = false;
    viewer.set(0, 0, 0);
    offset.set(0, 0, 0);
    cameraHeight = 0;
    updateCamera(1000);
    head.renderer.render(head.scene, head.camera);
    if (frozen) pauseHead();
    status(loaded ? '' : 'Patient avatar unavailable');
  }

  return {
    async init(node) {
      if (container === node && head) return;
      this.dispose();
      container = node;
      filter = node.style.filter;
      surface = document.createElement('div');
      Object.assign(surface.style, { position: 'relative', width: '100%', height: '100%', overflow: 'hidden' });
      message = document.createElement('div');
      message.hidden = true;
      message.setAttribute('role', 'status');
      Object.assign(message.style, {
        position: 'absolute', left: '50%', top: '50%', transform: 'translate(-50%, -50%)',
        padding: '0.65em 1em', borderRadius: '0.4em', color: 'white', background: '#24393d',
        zIndex: '1', pointerEvents: 'none',
      });
      surface.append(message);
      node.append(surface);

      try {
        head = new TalkingHead(surface, {
          ttsEndpoint: 'N/A',
          lipsyncModules: [],
          cameraView: 'upper',
          cameraRotateEnable: false,
          avatarIdleEyeContact: 0.25,
          avatarSpeakingEyeContact: 0.5,
          lightAmbientIntensity: 1.25,
          lightDirectColor: 0xffffff,
          lightDirectIntensity: 2.2,
          lightDirectPhi: 0.8,
          lightDirectTheta: 0.8,
          modelPixelRatio: Math.min(1, 1.7 / (window.devicePixelRatio || 1)),
          update: tick,
        });
      } catch (error) {
        status('3D scene unavailable');
        report('3D renderer initialization failed', error);
      }
    },

    loadCase(c, selected) {
      const revision = ++version;
      pending = pending.then(() => showCase(c, selected, revision)).catch(error => {
        if (revision !== version) return;
        report('Patient scene setup failed', error);
        status('Patient scene unavailable');
      });
      return pending;
    },

    attachRemoteAudio(stream) {
      resetAudio();
      const revision = audioRevision;
      try {
        const player = new Audio();
        audio = player;
        player.autoplay = true;
        player.srcObject = stream;
        if (head) {
          try {
            const source = head.audioCtx.createMediaStreamSource(stream);
            source.connect(head.audioAnalyzerNode);
            audioSource = source;
            player.muted = true; // TalkingHead already plays this stream.
            if (!frozen && head.audioCtx.state !== 'running') {
              void head.audioCtx.resume().catch((error: unknown) => {
                if (revision !== audioRevision) return;
                audioSource?.disconnect();
                audioSource = undefined;
                player.muted = false;
                void player.play().catch(playError => report('Remote audio playback failed', playError));
                report('Audio context could not resume', error);
              });
            }
            setupLipSync();
          } catch (error) {
            report('Remote Web Audio setup failed', error);
          }
        }
        if (!frozen) void player.play().catch(error => report('Remote audio playback failed', error));
      } catch (error) {
        report('Attaching remote audio failed', error);
      }
    },

    applyTool(call) {
      if (!patient || patient.departed) return;
      try {
        switch (call.name) {
          case 'set_mood': patient.setMood(call.args.mood); break;
          case 'show_cue':
            patient.showCue(call.args.cue);
            gazeIn = 0;
            break;
          case 'perform_exam':
            patient.performExam(call.args.test);
            gazeIn = 0;
            break;
          case 'body_action': patient.bodyAction(call.args.action); break;
        }
      } catch (error) {
        report('Patient action failed', error);
      }
    },

    setViewer(state) {
      faceVisible = state.mode !== 'none' && state.faceVisible;
      if (faceVisible) {
        viewer.set(clamp(state.head.x, -1, 1), clamp(state.head.y, -1, 1), clamp(state.head.z, 0, 1));
      } else viewer.set(0, 0, 0);
    },

    setSpeaking(speaking) {
      try {
        patient?.setSpeaking(speaking, !!audioSource && !!lipSync);
      } catch (error) {
        report('Speech animation failed', error);
      }
    },

    setHeartRate(value) {
      if (!Number.isFinite(value)) return;
      bpm = value;
      room?.monitor?.setHeartRate(bpm);
    },

    freeze(on) {
      if (frozen === on) return;
      frozen = on;
      if (container) container.style.filter = on ? [filter === 'none' ? '' : filter, 'blur(5px)'].filter(Boolean).join(' ') : filter;
      if (on) {
        pauseHead();
        audio?.pause();
      } else {
        head?.start();
        if (audioSource && head?.audioCtx.state !== 'running') {
          void head.audioCtx.resume().catch((error: unknown) => report('Audio context could not resume', error));
        }
        if (audio) void audio.play().catch(error => report('Remote audio playback failed', error));
      }
    },

    dispose() {
      version++;
      pending = Promise.resolve();
      resetAudio();
      const owner = head;
      head = undefined;
      try {
        patient?.clear();
        room?.dispose();
        if (lipSync) {
          owner.audioSpeechGainNode.disconnect(lipSync);
          lipSync.disconnect();
        }
        if (owner) {
          const context: AudioContext = owner.audioCtx;
          owner.scene.environment?.dispose();
          owner.dispose();
          void context.close().catch(error => report('Audio context disposal failed', error));
        }
      } catch (error) {
        report('Scene disposal failed', error);
      }
      if (container) container.style.filter = filter;
      surface?.remove();
      container = undefined;
      surface = undefined;
      message = undefined;
      patient = undefined;
      room = undefined;
      lipSync = undefined;
      lipSyncSetup = undefined;
      frozen = false;
    },
  };
}
