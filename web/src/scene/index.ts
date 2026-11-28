import { HeadAudio } from '@headaudio';
import { TalkingHead } from '@talkinghead';
import { MathUtils, Vector3 } from 'three';
import type {
  CaseFile, Location, NonverbalState, PatientToolCall, Phase, RelativeEmotion, Setting, StudentAction,
} from '../../../shared/types';
import { createEncounter } from './encounter';
import { cameraFov, roomFrames } from './layout';
import { createNameTags } from './nameTags';
import { createPatient } from './patient';
import { createRelatives } from './relatives';
import { createRoom } from './room';

export interface SceneController {
  init(container: HTMLElement): Promise<void>;
  loadCase(c: CaseFile, setting: Setting): Promise<void>;
  performAction(action: StudentAction): Promise<void>;
  setPhase(phase: Phase, location: Location, relativesPresent: string[]): void;
  patientEnter(): Promise<void>;
  relativeSay(relativeId: string, text: string, emotion?: RelativeEmotion): Promise<void>;
  revealNameTag(id: string): void;
  setActiveSpeaker(id: string): void;
  attachRemoteAudio(stream: MediaStream): void;
  applyTool(call: PatientToolCall): void;
  setViewer(state: NonverbalState): void;
  setSpeaking(speaking: boolean, text?: string): void;
  setHeartRate(bpm: number): void;
  freeze(on: boolean): void;
  dispose(): void;
}

const clamp = (value: number, min: number, max: number) =>
  MathUtils.clamp(Number.isFinite(value) ? value : 0, min, max);
const report = (what: string, error: unknown) => console.warn('[scene] ' + what, error);

export function createScene(): SceneController {
  let container: HTMLElement | undefined;
  let surface: HTMLElement | undefined;
  let message: HTMLElement | undefined;
  let fade: HTMLElement | undefined;
  let tags: ReturnType<typeof createNameTags> | undefined;
  let filter = '';
  let head: any;
  let patient: ReturnType<typeof createPatient> | undefined;
  let room: ReturnType<typeof createRoom> | undefined;
  let encounter: ReturnType<typeof createEncounter> | undefined;
  let relatives: ReturnType<typeof createRelatives> | undefined;
  let newsReaction: { remaining: number; ids: string[] } | undefined;
  let caseScope: AbortController | undefined;
  let fallbackFrame = 0;
  let activeSpeaker = 'patient';
  let speaking = false;
  let frameError = false;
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
    const frame = encounter?.view ?? roomFrames[setting];
    offsetTarget.set(viewer.x * 0.115, -viewer.y * 0.095, viewer.z * 0.065).clampLength(0, 0.15);
    offset.lerp(offsetTarget, Math.min(1, dt / 135));
    const place = encounter?.place ?? 'room';
    const camera = head.camera;
    camera.position.copy(frame.position).add(offset);
    cameraTarget.copy(frame.target);
    camera.lookAt(cameraTarget);
    head.controls.target.copy(cameraTarget);
    camera.updateMatrixWorld();

    // Widen the vertical field of view on narrow containers to keep the
    // shoulders and raised hands in the shot.
    const aspect = Math.max(0.01, surface.clientWidth / Math.max(1, surface.clientHeight));
    camera.aspect = aspect;
    const fov = cameraFov(aspect, place, setting, encounter?.wideView ?? false);
    camera.fov = MathUtils.lerp(camera.fov, fov, Math.min(1, dt / 150));
    camera.updateProjectionMatrix();
  }

  function updateGaze(dt: number) {
    if (!patient || patient.moving || !surface || !encounter?.patientVisible) return;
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

  function update(dt: number, frameDt: number) {
    // The vendor caps the update callback delta for pose stability. Use its
    // animation clock for the room so walking and cues keep time at low FPS.
    updateCamera(dt);
    if (audioSource && lipSync) {
      try {
        lipSync.update(frameDt);
      } catch (error) {
        const failed = lipSync;
        lipSync = undefined;
        try { head.audioSpeechGainNode.disconnect(failed); } catch {}
        try { failed.disconnect(); } catch {}
        report('Lip-sync update failed', error);
      }
    }
    const synced = !!audioSource && !!lipSync;
    relatives?.setRemoteMouth(!synced && speaking && activeSpeaker !== 'patient' ? activeSpeaker : undefined);
    patient?.update(dt, synced && activeSpeaker === 'patient');
    updateGaze(dt);
    if (newsReaction) {
      newsReaction.remaining -= dt;
      if (newsReaction.remaining <= 0) {
        const present = new Set(encounter?.relativesPresent);
        relatives?.reactToNews(newsReaction.ids.filter(id => present.has(id)));
        newsReaction = undefined;
      }
    }
    relatives?.update(dt, speaking && activeSpeaker === 'patient' && !!encounter?.patientVisible, head.armature);
    tags?.update(head.camera, relatives?.speaker ?? (speaking ? activeSpeaker : undefined), Number(fade?.style.opacity) > 0);
    room?.monitor?.update(dt);
  }

  function updateSafely(dt: number, frameDt: number) {
    try {
      update(dt, frameDt);
    } catch (error) {
      if (!frameError) report('Scene frame update failed', error);
      frameError = true;
    }
  }

  function tick(frameDt: number) {
    const clock: number = head.animClock;
    const dt = lastFrame ? Math.max(0, Math.min(200, clock - lastFrame)) : frameDt;
    lastFrame = clock;
    updateSafely(dt, frameDt);
  }

  function speakerAvatar(id = activeSpeaker) {
    return id === 'patient' ? head : relatives?.avatar(id);
  }

  function clearVisemes(avatar: any) {
    for (const [key, target] of Object.entries(avatar?.mtAvatar ?? {})) {
      if (key.startsWith('viseme_')) Object.assign(target as object, { newvalue: 0, needsUpdate: true });
    }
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
    clearVisemes(speakerAvatar());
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
          const target = speakerAvatar()?.mtAvatar?.[key];
          if (audioSource && target) Object.assign(target, { newvalue: value, needsUpdate: true });
        };
        processor.onstarted = () => {
          if (activeSpeaker !== 'patient') {
            speakerAvatar()?.speakWithHands();
          } else if (patient && !patient.moving && !patient.gazeOverride()) {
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

  async function showCase(c: CaseFile, selected: Setting, revision: number, signal: AbortSignal) {
    if (revision !== version || !head || !surface || !fade) return;
    const owner = head;
    setting = selected;
    status('Loading patient…');
    patient?.clear();
    patient = undefined;
    resetAudio();
    cancelAnimationFrame(fallbackFrame);
    fallbackFrame = 0;
    encounter = undefined;
    relatives?.dispose();
    relatives = undefined;
    tags?.clear();
    newsReaction = undefined;
    room?.dispose();
    room = undefined;
    fade.style.opacity = '0';
    if (owner.armature) owner.armature.visible = false;
    speaking = false;

    const { url, body } = c.patient.avatar;
    let patientUrl = url;
    let loaded = false;
    const fallback = body === 'F' ? '/avatars/julia.glb' : '/avatars/david.glb';
    for (const avatar of new Set([url, fallback, '/avatars/mpfb.glb'])) {
      if (revision !== version) return;
      try {
        await owner.showAvatar({ url: avatar, body: avatar.endsWith('/mpfb.glb') ? 'F' : body, avatarMood: c.patient.baselineMood }, null, () => {
          if (revision !== version) throw new Error('Patient load superseded');
        });
        loaded = true;
        patientUrl = avatar;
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
    const directIntensity = owner.lightDirect.intensity;
    const ambientVisible = owner.lightAmbient.visible;
    room = createRoom(setting, visible => {
      owner.lightAmbient.visible = !visible && ambientVisible;
      owner.lightDirect.intensity = visible ? 1.65 : directIntensity;
    });
    room.monitor?.setHeartRate(bpm);
    head.scene.add(room.group);
    tags?.setRoom(room.group);
    head.scene.background = room.background;
    if (!loaded) head.scene.add(head.lightAmbient, head.lightDirect);

    if (loaded) {
      try { patient = createPatient(head, c, setting); }
      catch (error) { report('Patient pose setup failed', error); }
      tags?.add('patient', c.patient.name, 'Patient', head.armature);
    }
    else if (head.armature) head.armature.visible = false;
    const family = createRelatives(c, head, surface, signal, tags, patientUrl);
    relatives = family;
    const scene = createEncounter(c, setting, room, head.audioCtx, patient, loaded ? head.armature : undefined,
      family, fade, () => frozen, signal);
    encounter = scene;
    activeSpeaker = scene.activeSpeaker;
    frameError = false;
    gazeIn = 0;
    lastFrame = 0;
    faceVisible = false;
    viewer.set(0, 0, 0);
    offset.set(0, 0, 0);
    updateCamera(1000);
    head.renderer.render(head.scene, head.camera);
    if (!loaded && !owner.isRunning) {
      let previous = performance.now();
      const renderRoom = (now: number) => {
        if (signal.aborted) return;
        fallbackFrame = requestAnimationFrame(renderRoom);
        if (!frozen) {
          updateSafely(Math.min(100, now - previous), Math.min(50, now - previous));
          try { owner.renderer.render(owner.scene, owner.camera); }
          catch (error) {
            cancelAnimationFrame(fallbackFrame);
            report('Room render failed', error);
          }
        }
        previous = now;
      };
      fallbackFrame = requestAnimationFrame(renderRoom);
    }
    if (frozen) pauseHead();
    await family.load();
    if (signal.aborted) return;
    if (frozen) pauseHead();
    scene.ready();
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
      fade = document.createElement('div');
      fade.setAttribute('aria-hidden', 'true');
      Object.assign(fade.style, {
        position: 'absolute', inset: '0', background: '#000', opacity: '0', zIndex: '2', pointerEvents: 'none',
      });
      surface.append(fade);
      tags = createNameTags(surface);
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
        // Dev-only handle for performance checks (draw calls, triangles, GPU memory) from the browser console.
        if ((import.meta as ImportMeta & { env?: { DEV?: boolean } }).env?.DEV) (window as unknown as { __vipHead?: unknown }).__vipHead = head;
      } catch (error) {
        status('3D scene unavailable');
        report('3D renderer initialization failed', error);
      }
    },

    loadCase(c, selected) {
      const revision = ++version;
      caseScope?.abort();
      const scope = new AbortController();
      caseScope = scope;
      pending = pending.then(() => showCase(c, selected, revision, scope.signal)).catch(error => {
        if (revision !== version) return;
        report('Patient scene setup failed', error);
        status('Patient scene unavailable');
      });
      return pending;
    },

    performAction: action => encounter?.perform(action) ?? Promise.resolve(),
    patientEnter: () => encounter?.patientEnter() ?? Promise.resolve(),
    relativeSay: (id, text, emotion) => relatives?.say(id, text, emotion) ?? Promise.resolve(),
    revealNameTag: id => tags?.reveal(id),
    setPhase(phase, location, relativesPresent) {
      try { encounter?.setPhase(phase, location, relativesPresent); }
      catch (error) { report('Encounter phase update failed', error); }
    },
    setActiveSpeaker(id) {
      if (id === activeSpeaker) return;
      try {
        clearVisemes(speakerAvatar());
        patient?.setSpeaking(false, false);
        relatives?.setRemoteMouth();
        activeSpeaker = id;
        speaking = false;
        gazeIn = 0;
        relatives?.refreshGaze();
      } catch (error) {
        report('Active speaker change failed', error);
      }
    },

    attachRemoteAudio(stream) {
      try {
        resetAudio();
        const revision = audioRevision;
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
      try {
        if (call.name === 'relative_action') {
          void encounter?.relativeAction(call.args.relative, call.args.action);
          return;
        }
        if (call.name === 'set_mood' && activeSpeaker !== 'patient') {
          relatives?.setMood(activeSpeaker, call.args.mood);
          return;
        }
        if (call.name === 'bad_news_received' && encounter?.relativesPresent.length) {
          newsReaction = { remaining: 1500, ids: encounter.relativesPresent };
        }
        if (!patient) return;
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
          case 'body_action':
            patient.bodyAction(call.args.action);
            gazeIn = 0;
            break;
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

    setSpeaking(on) {
      try {
        const changed = on !== speaking;
        speaking = on;
        const synced = !!audioSource && !!lipSync;
        if (activeSpeaker === 'patient') patient?.setSpeaking(on, synced);
        else if (on && changed && !synced) speakerAvatar()?.speakWithHands();
        relatives?.setRemoteMouth(on && !synced && activeSpeaker !== 'patient' ? activeSpeaker : undefined);
        if (changed) relatives?.refreshGaze();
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
      try {
        if (container) container.style.filter = on ? [filter === 'none' ? '' : filter, 'blur(5px)'].filter(Boolean).join(' ') : filter;
        if (on) {
          pauseHead();
          audio?.pause();
        } else {
          head?.start();
          if (head && head.audioCtx.state !== 'running') {
            void head.audioCtx.resume().catch((error: unknown) => report('Audio context could not resume', error));
          }
          if (audio) void audio.play().catch(error => report('Remote audio playback failed', error));
        }
      } catch (error) {
        report('Scene freeze failed', error);
      }
    },

    dispose() {
      version++;
      pending = Promise.resolve();
      caseScope?.abort();
      caseScope = undefined;
      cancelAnimationFrame(fallbackFrame);
      fallbackFrame = 0;
      encounter = undefined;
      relatives?.dispose();
      relatives = undefined;
      const owner = head;
      try {
        resetAudio();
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
      head = undefined;
      if (container) container.style.filter = filter;
      surface?.remove();
      container = undefined;
      surface = undefined;
      message = undefined;
      fade = undefined;
      tags = undefined;
      newsReaction = undefined;
      patient = undefined;
      room = undefined;
      lipSync = undefined;
      lipSyncSetup = undefined;
      frozen = false;
    },
  };
}
