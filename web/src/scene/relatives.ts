import { TalkingHead } from '@talkinghead';
import { Object3D, Vector3 } from 'three';
// @ts-expect-error The vendored English lip-sync module has no declarations.
import { LipsyncEn } from '../../../vendor/TalkingHead/modules/lipsync-en.mjs';
import type { CaseFile, Relative } from '../../../shared/types';
import { bus } from '../bus';

const report = (error: unknown) => console.warn('[scene] Relative avatar or speech failed', error);

function boundedPlayback(
  signal: AbortSignal, limit: number, play: (finish: () => void) => () => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return resolve();
    let cleanup = () => {};
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
      resolve();
    };
    const cancel = () => {
      try { cleanup(); } catch (error) { report(error); }
      finish();
    };
    const timer = window.setTimeout(cancel, limit);
    signal.addEventListener('abort', cancel, { once: true });
    try {
      cleanup = play(finish);
    } catch (error) {
      finish();
      reject(error);
    }
  });
}

function browserSpeech(text: string, body: 'M' | 'F', signal: AbortSignal, mouth: (on: boolean) => void) {
  const synth = window.speechSynthesis;
  if (!synth || typeof SpeechSynthesisUtterance === 'undefined') return Promise.resolve();
  const utterance = new SpeechSynthesisUtterance(text);
  const english = synth.getVoices().filter(voice => /^en(?:[-_]|$)/i.test(voice.lang));
  const matching = body === 'F'
    ? /\b(?:female|zira|jenny|aria|samantha|karen|moira|susan|hazel|natasha|serena|veena)\b/i
    : /\b(?:male|david|mark|guy|daniel|alex|fred|george|ryan|oliver|thomas)\b/i;
  utterance.voice = english.find(voice => matching.test(voice.name)) ?? english[0] ?? null;
  utterance.lang = utterance.voice?.lang ?? 'en-US';
  utterance.pitch = body === 'F' ? 1.04 : 0.90;
  return boundedPlayback(signal, Math.max(5000, text.length * 125 + 2500), finish => {
    utterance.onstart = () => {
      if (!signal.aborted) {
        try { mouth(true); } catch (error) { report(error); }
      }
    };
    utterance.onend = finish;
    utterance.onerror = event => {
      if (!signal.aborted && event.error !== 'canceled' && event.error !== 'interrupted') report(event.error);
      finish();
    };
    synth.speak(utterance);
    return () => {
      utterance.onstart = utterance.onend = utterance.onerror = null;
      synth.cancel();
    };
  });
}

function speechChunks(text: string) {
  const chunks: string[] = [];
  let rest = text.trim();
  while (rest.length > 400) {
    const space = rest.lastIndexOf(' ', 400);
    const split = space > 0 ? space : 400;
    chunks.push(rest.slice(0, split));
    rest = rest.slice(split).trimStart();
  }
  if (rest) chunks.push(rest);
  return chunks;
}

export function createRelatives(
  c: CaseFile, owner: any, surface: HTMLElement, signal: AbortSignal,
  onFocus: (id?: string) => void,
) {
  const context: AudioContext = owner.audioCtx;
  const definitions = new Map(c.record.relatives.filter(relative => relative.id).map(relative => [relative.id, relative]));
  const avatars = new Map<string, any>();
  const point = new Vector3();
  let localMouth: string | undefined;
  let remoteMouth: string | undefined;
  let gazeIn = 0;
  let gestureIn = 4000;
  let stepAngle = 0;
  let stepStrength = 0;
  let queue = Promise.resolve();

  function clearMouth(id: string | undefined) {
    const jaw = id && avatars.get(id)?.mtAvatar?.jawOpen;
    if (jaw) Object.assign(jaw, { realtime: null, needsUpdate: true });
  }

  async function load(relative: Relative) {
    if (!relative.avatar || signal.aborted) return;
    let avatar: any;
    try {
      avatar = new TalkingHead(surface, {
        avatarOnly: true, avatarOnlyScene: owner.scene, avatarOnlyCamera: owner.camera,
        audioCtx: context, ttsEndpoint: 'N/A', lipsyncModules: [], lipsyncLang: 'en',
        avatarIdleEyeContact: 0.55, avatarSpeakingEyeContact: 0.8,
      });
      // The primary head owns the shared audio context and its freeze state.
      avatar.stop = () => { avatar.isRunning = false; };
      avatar.lipsync.en = new LipsyncEn();
      const fallback = relative.avatar.body === 'F' ? '/avatars/julia.glb' : '/avatars/david.glb';
      for (const url of new Set([relative.avatar.url, fallback])) {
        try {
          await avatar.showAvatar({ ...relative.avatar, url, lipsyncLang: 'en' }, null, () => {
            if (signal.aborted) throw new Error('Relative load superseded');
          });
          if (signal.aborted) break;
          avatar.armature.visible = false;
          avatars.set(relative.id, avatar);
          return;
        } catch (error) {
          if (signal.aborted) break;
          report(error);
        }
      }
      avatar.dispose();
    } catch (error) {
      if (!signal.aborted) report(error);
    }
  }

  async function speak(id: string, text: string) {
    const relative = definitions.get(id);
    if (!relative || !text.trim() || signal.aborted) return;
    const avatar = avatars.get(id);
    const body = relative.avatar?.body ?? 'M';
    const voice = relative.voice ?? (body === 'F' ? 'coral' : 'echo');
    let speaking = false;
    const begin = () => {
      if (speaking) return;
      speaking = true;
      onFocus(id);
      bus.emit('relative:speaking', { relative: id, speaking: true });
    };
    try {
      for (const chunk of speechChunks(text)) {
        if (signal.aborted) break;
        try {
          const response = await fetch('/api/tts', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ text: chunk, voice }),
            signal: AbortSignal.any([signal, AbortSignal.timeout(9000)]),
          });
          if (!response.ok) throw new Error(`TTS returned ${response.status}`);
          const decoded = await context.decodeAudioData(await response.arrayBuffer());
          if (signal.aborted) break;
          await Promise.race([
            context.resume(),
            new Promise<never>((_, reject) => window.setTimeout(() => reject(new Error('Audio resume timed out')), 1000)),
          ]);
          if (signal.aborted) break;
          begin();
          await boundedPlayback(signal, decoded.duration * 1000 + 2500, finish => {
            if (avatar) {
              avatar.speakWithHands();
              const words = chunk.match(/\S+/g) ?? [];
              const weights = words.map(word => Math.max(2, word.length));
              const unit = decoded.duration * 1000 / weights.reduce((sum, weight) => sum + weight, 0);
              let time = 0;
              const wtimes = weights.map(weight => {
                const start = time;
                time += weight * unit;
                return start;
              });
              avatar.speakAudio({ audio: decoded, words, wtimes, wdurations: weights.map(weight => weight * unit) },
                { lipsyncLang: 'en', isRaw: true });
              const source: AudioBufferSourceNode | undefined = avatar.audioSpeechSource;
              if (source?.buffer !== decoded) throw new Error('Relative audio did not start');
              source.addEventListener('ended', finish, { once: true });
              return () => avatar.stopSpeaking();
            }
            const source = context.createBufferSource();
            source.buffer = decoded;
            source.connect(context.destination);
            source.onended = () => { source.disconnect(); finish(); };
            source.start();
            return () => source.stop();
          });
        } catch (error) {
          if (signal.aborted) break;
          report(error);
          begin();
          await browserSpeech(chunk, body, signal, on => {
            localMouth = on ? id : undefined;
            if (on) avatar?.speakWithHands();
          });
          clearMouth(localMouth);
          localMouth = undefined;
        }
      }
    } finally {
      clearMouth(localMouth);
      localMouth = undefined;
      if (speaking) {
        onFocus();
        bus.emit('relative:speaking', { relative: id, speaking: false });
      }
    }
  }

  return {
    load: () => Promise.all([...definitions.values()].map(load)),
    avatar: (id: string) => avatars.get(id),
    has: (id: string) => avatars.has(id),
    armature: (id: string): Object3D | undefined => avatars.get(id)?.armature,
    say(id: string, text: string) {
      queue = queue.then(() => speak(id, text)).catch(report);
      return queue;
    },
    setRemoteMouth(id?: string) {
      if (remoteMouth !== id) clearMouth(remoteMouth);
      remoteMouth = id;
    },
    setStride(angle: number, strength: number) {
      stepAngle = angle;
      stepStrength = strength;
    },
    update(dt: number, visible: string | undefined, watchPatient: boolean, patient: Object3D | undefined) {
      gazeIn -= dt;
      gestureIn -= dt;
      for (const [id, avatar] of avatars) {
        if (id !== visible) continue;
        const jaw = avatar.mtAvatar.jawOpen;
        if (jaw && (id === localMouth || id === remoteMouth)) {
          const time = avatar.animClock;
          const pulse = Math.max(0, Math.sin(time * 0.024) + 0.35 * Math.sin(time * 0.046));
          Object.assign(jaw, { realtime: pulse * 0.24, needsUpdate: true });
        }
        if (gazeIn <= 0 && stepStrength === 0) {
          if (watchPatient && patient) {
            const head = patient.getObjectByName('Head') ?? patient;
            head.getWorldPosition(point).project(owner.camera);
            const rect = surface.getBoundingClientRect();
            avatar.lookAt(rect.left + (point.x + 1) * rect.width / 2, rect.top + (1 - point.y) * rect.height / 2, 1400);
          } else {
            avatar.makeEyeContact(1400);
          }
          gazeIn = 1100;
        }
        if (gestureIn <= 0) {
          if (!stepStrength && !watchPatient && !avatar.isSpeaking && id !== remoteMouth && id !== localMouth) {
            avatar.playGesture('side', 0.8, false, 320);
          }
          gestureIn = 5900;
        }
        avatar.animate(dt);
        if (stepStrength) {
          for (const side of ['Left', 'Right']) {
            const swing = Math.sin(stepAngle + (side === 'Left' ? 0 : Math.PI)) * stepStrength;
            avatar.armature.getObjectByName(side + 'UpLeg')?.rotateX(-swing * 0.27);
            avatar.armature.getObjectByName(side + 'Leg')?.rotateX(-Math.max(0, -swing) * 0.30);
            avatar.armature.getObjectByName(side + 'Arm')?.rotateX(swing * 0.12);
          }
        }
      }
    },
    refreshGaze() { gazeIn = 0; },
    dispose() {
      for (const avatar of avatars.values()) {
        try { avatar.dispose(); } catch (error) { report(error); }
      }
      avatars.clear();
    },
  };
}
