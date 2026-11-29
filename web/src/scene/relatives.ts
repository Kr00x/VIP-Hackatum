import { TalkingHead } from '@talkinghead';
import { Color, MathUtils, Mesh, MeshStandardMaterial, Object3D, Vector3 } from 'three';
// @ts-expect-error The vendored English lip-sync module has no declarations.
import { LipsyncEn } from '../../../vendor/TalkingHead/modules/lipsync-en.mjs';
import type { CaseFile, Mood, Relative, RelativeEmotion } from '../../../shared/types';
import { bus } from '../bus';
import { createCheekWipe, createTears, expressions, setMorph } from './emotion';
import type { createNameTags } from './nameTags';
import { GFX_BASE } from './gfx';

// Key by patient armature so separate encounters never share a speaking visitor.
const familyGaze = new WeakMap<Object3D, Object3D>();
export function speakingRelativeHead(patient: Object3D) {
  return familyGaze.get(patient);
}

const report = (error: unknown) => console.warn('[scene] Relative avatar or speech failed', error);
const voiceInstructions: Record<RelativeEmotion, string> = {
  calm: 'Speak naturally and steadily at a conversational volume, with clear phrasing. Never read stage directions aloud.',
  worried: 'Sound audibly tense and worried; speak a little faster, with tight breath and brief pauses before questions. Never read stage directions aloud.',
  sad: 'Speak quietly and slowly, with a low, subdued tone and longer pauses. Never read stage directions aloud.',
  crying: 'Sound truly tearful: shaky breaths, a breaking voice, and small sniffles between phrases. Speak slowly and struggle to steady yourself. Never read stage directions aloud.',
  angry: 'Sound clearly upset: speak louder, sharper, clipped, and exasperated, with tense emphatic phrasing. Never read stage directions aloud.',
  relieved: 'Audibly exhale as tension releases, then speak warmly and lightly, sounding relieved. Never read stage directions aloud.',
};
const moodEmotions: Partial<Record<Mood, RelativeEmotion>> = {
  neutral: 'calm', fear: 'worried', sad: 'sad', angry: 'angry', happy: 'relieved',
};

function tintLook(root: Object3D, look: NonNullable<Relative['look']>) {
  const restore: (() => void)[] = [];
  root.traverse(object => {
    if (!(object instanceof Mesh) || Array.isArray(object.material)) return;
    const original = object.material;
    if (!(original instanceof MeshStandardMaterial)) return;
    const names = object.name + ' ' + original.name;
    const outfit = /Wolf3D_Outfit_Top|female_casualsuit01/i.test(names);
    const hair = /Wolf3D_Hair|Wolf3D_Beard|ponytail01/i.test(names);
    const tint = outfit ? look.outfit : hair ? look.hair : undefined;
    if (!tint || !/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(tint)) return;
    const material = original.clone();
    if (outfit) {
      // Recolour the fabric without the original dye in the base-colour map.
      material.color.set(tint);
      material.map = null;
    } else {
      material.color.multiply(new Color(tint));
    }
    object.material = material;
    restore.push(() => { object.material = original; material.dispose(); });
  });
  return () => restore.forEach(undo => undo());
}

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
  // A short first sentence gets audible sooner while keeping the established
  // request size limit for every later chunk.
  const sentenceEnd = rest.search(/[.!?](?:["'”’)]*)?(?:\s|$)/);
  if (sentenceEnd >= 0 && sentenceEnd < 180) {
    const end = sentenceEnd + 1;
    chunks.push(rest.slice(0, end).trim());
    rest = rest.slice(end).trimStart();
  }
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
  tags: ReturnType<typeof createNameTags> | undefined, patientUrl: string,
) {
  const context: AudioContext = owner.audioCtx;
  const definitions = new Map(c.record.relatives.filter(relative => relative.id).map(relative => [relative.id, relative]));
  const avatars = new Map<string, any>();
  const reactions = new Map<string, {
    emotion: RelativeEmotion; age: number; hold: number; curl: number; dip: number;
    tears: ReturnType<typeof createTears>; wipe: ReturnType<typeof createCheekWipe>; undoTint?: () => void;
  }>();
  const steps = new Map<string, { angle: number; strength: number }>();
  const morphKeys = new Set(Object.values(expressions).flatMap(expression =>
    Object.keys(expression.morphs).flatMap(key => key === 'browInnerUp' ? [key] : [key + 'Left', key + 'Right'])));
  const point = new Vector3();
  let localMouth: string | undefined;
  let localSpeaker: string | undefined;
  let remoteMouth: string | undefined;
  let gazeIn = 0;
  let releaseIn = 0;
  let gazePatient: Object3D | undefined;
  let gestureIn = 4000;
  let queue = Promise.resolve();

  function setEmotion(avatar: any, emotion: RelativeEmotion) {
    avatar.setMood(expressions[emotion].mood);
    for (const key of morphKeys) setMorph(avatar, key, null);
    for (const [key, value] of Object.entries(expressions[emotion].morphs)) {
      if (key === 'browInnerUp') setMorph(avatar, key, value);
      else for (const side of ['Left', 'Right']) setMorph(avatar, key + side, value);
    }
  }

  function emote(id: string, emotion: RelativeEmotion, hold = 15000, mood?: Mood) {
    const reaction = reactions.get(id);
    const avatar = avatars.get(id);
    if (!reaction || !avatar) return;
    if (reaction.emotion !== emotion) reaction.age = 0;
    reaction.emotion = emotion;
    reaction.hold = hold;
    setEmotion(avatar, emotion);
    if (mood && expressions[emotion].mood !== mood) avatar.setMood(mood);
  }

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
          const shared = url === patientUrl;
          const look = relative.look ?? (shared ? { outfit: '#3e79b4', hair: '#494054' } : undefined);
          if (shared) avatar.armature.scale.multiplyScalar(0.97);
          reactions.set(relative.id, {
            emotion: 'calm', age: 0, hold: Infinity, curl: 0, dip: 0,
            tears: createTears(avatar.armature), wipe: createCheekWipe(avatar.armature),
            undoTint: look ? tintLook(avatar.armature, look) : undefined,
          });
          tags?.add(relative.id, relative.name, relative.relation, avatar.armature);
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

  async function speak(id: string, text: string, emotion?: RelativeEmotion) {
    const relative = definitions.get(id);
    if (!relative || !text.trim() || signal.aborted) return;
    const avatar = avatars.get(id);
    const body = relative.avatar?.body ?? 'M';
    const voice = relative.voice ?? (body === 'F' ? 'coral' : 'echo');
    const feeling = emotion ?? reactions.get(id)?.emotion ?? 'calm';
    const chunks = speechChunks(text);
    // Fetch and decode in parallel; playback below remains strictly ordered.
    // Starting all requests now removes inter-sentence network round trips.
    const decodedChunks = chunks.map(async chunk => {
      const response = await fetch('/api/tts', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: chunk, voice, instructions: voiceInstructions[feeling] }),
        signal: AbortSignal.any([signal, AbortSignal.timeout(9000)]),
      });
      if (!response.ok) throw new Error(`TTS returned ${response.status}`);
      return context.decodeAudioData(await response.arrayBuffer());
    });
    // Mark every rejection as observed immediately; a later chunk may fail
    // while an earlier one is still playing.
    const settledChunks = decodedChunks.map(promise => promise.then(
      value => ({ value }), error => ({ error }),
    ));
    let speaking = false;
    const begin = () => {
      if (speaking) return;
      speaking = true;
      localSpeaker = id;
      emote(id, feeling, Infinity);
      bus.emit('relative:speaking', { relative: id, speaking: true });
    };
    try {
      for (let index = 0; index < chunks.length; index++) {
        const chunk = chunks[index];
        if (signal.aborted) break;
        try {
          const result = await settledChunks[index];
          if ('error' in result) throw result.error;
          const decoded = result.value;
          if (signal.aborted) break;
          await Promise.race([
            context.resume(),
            new Promise<never>((_, reject) => window.setTimeout(() => reject(new Error('Audio resume timed out')), 1000)),
          ]);
          if (signal.aborted) break;
          begin();
          await boundedPlayback(signal, decoded.duration * 1000 + 2500, finish => {
            if (avatar) {
              if (reactions.get(id)?.emotion !== 'crying') avatar.speakWithHands();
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
            if (on && reactions.get(id)?.emotion !== 'crying') avatar?.speakWithHands();
          });
          clearMouth(localMouth);
          localMouth = undefined;
        }
      }
    } finally {
      clearMouth(localMouth);
      localMouth = undefined;
      if (speaking) {
        localSpeaker = undefined;
        const reaction = reactions.get(id);
        if (reaction) reaction.hold = 15000;
        bus.emit('relative:speaking', { relative: id, speaking: false });
      }
    }
  }

  return {
    load: () => Promise.all([...definitions.values()].map(load)),
    avatar: (id: string) => avatars.get(id),
    has: (id: string) => avatars.has(id),
    armature: (id: string): Object3D | undefined => avatars.get(id)?.armature,
    get speaker() { return localSpeaker; },
    reactToNews(ids: Iterable<string>) {
      for (const id of ids) {
        const relative = definitions.get(id);
        if (relative) emote(id, relative.authorized || relative.relationship === 'supportive' ? 'crying' : 'worried');
      }
    },
    setMood(id: string, mood: Mood) {
      emote(id, moodEmotions[mood] ?? 'calm', Infinity, mood);
    },
    say(id: string, text: string, emotion?: RelativeEmotion) {
      queue = queue.then(() => speak(id, text, emotion)).catch(report);
      return queue;
    },
    setRemoteMouth(id?: string) {
      if (remoteMouth !== id) clearMouth(remoteMouth);
      remoteMouth = id;
    },
    setStride(id: string, angle: number, strength: number) {
      if (strength) steps.set(id, { angle, strength });
      else steps.delete(id);
    },
    update(dt: number, watchPatient: boolean, patient: Object3D | undefined) {
      if (!GFX_BASE && patient) {
        gazePatient = patient;
        const speaker = localSpeaker ?? remoteMouth;
        const visitor: Object3D | undefined = speaker ? avatars.get(speaker)?.armature : undefined;
        if (patient.visible && visitor?.visible && !watchPatient) {
          familyGaze.set(patient, visitor.getObjectByName('Head') ?? visitor);
          releaseIn = 600;
        } else {
          releaseIn -= dt;
          if (releaseIn <= 0 || !patient.visible || watchPatient) familyGaze.delete(patient);
        }
      }
      gazeIn -= dt;
      gestureIn -= dt;
      for (const [id, avatar] of avatars) {
        const reaction = reactions.get(id)!;
        const step = steps.get(id);
        reaction.hold -= dt;
        reaction.age += dt;
        if (reaction.hold <= 0 && id !== localSpeaker) {
          const tense = reaction.emotion === 'sad' || reaction.emotion === 'crying' || reaction.emotion === 'angry';
          emote(id, tense ? 'worried' : 'calm', tense ? 15000 : Infinity);
        }
        if (!avatar.armature.visible) continue;
        const jaw = avatar.mtAvatar.jawOpen;
        if (jaw && (id === localMouth || id === remoteMouth)) {
          const time = avatar.animClock;
          const pulse = Math.max(0, Math.sin(time * 0.024) + 0.35 * Math.sin(time * 0.046));
          Object.assign(jaw, { realtime: pulse * 0.24, needsUpdate: true });
        }
        const crying = reaction.emotion === 'crying';
        if (gazeIn <= 0 && !step && !crying) {
          if (watchPatient && patient) {
            const head = patient.getObjectByName('Head') ?? patient;
            head.getWorldPosition(point).project(owner.camera);
            const rect = surface.getBoundingClientRect();
            avatar.lookAt(rect.left + (point.x + 1) * rect.width / 2, rect.top + (1 - point.y) * rect.height / 2, 1400);
          } else {
            avatar.makeEyeContact(1400);
          }
        }
        if (gestureIn <= 0 && reaction.emotion === 'calm') {
          if (!step && !watchPatient && !avatar.isSpeaking && id !== remoteMouth && id !== localMouth) {
            avatar.playGesture('side', 0.8, false, 320);
          }
        }
        avatar.animate(dt);
        const { curl, dip } = expressions[reaction.emotion];
        const blend = Math.min(1, dt / 360);
        reaction.curl = MathUtils.lerp(reaction.curl, curl, blend);
        reaction.dip = MathUtils.lerp(reaction.dip, dip, blend);
        avatar.armature.getObjectByName('Spine1')?.rotateX(reaction.curl);
        avatar.armature.getObjectByName('Head')?.rotateX(reaction.dip);
        reaction.tears?.update(crying ? reaction.age : undefined);
        if (crying && !step) reaction.wipe?.(reaction.age);
        if (step) {
          for (const side of ['Left', 'Right']) {
            const swing = Math.sin(step.angle + (side === 'Left' ? 0 : Math.PI)) * step.strength;
            avatar.armature.getObjectByName(side + 'UpLeg')?.rotateX(-swing * 0.27);
            avatar.armature.getObjectByName(side + 'Leg')?.rotateX(-Math.max(0, -swing) * 0.30);
            avatar.armature.getObjectByName(side + 'Arm')?.rotateX(swing * 0.12);
          }
        }
      }
      if (gazeIn <= 0) gazeIn = 1100;
      if (gestureIn <= 0) gestureIn = 5900;
    },
    refreshGaze() { gazeIn = 0; },
    dispose() {
      if (gazePatient) familyGaze.delete(gazePatient);
      for (const reaction of reactions.values()) {
        reaction.tears?.dispose();
        reaction.undoTint?.();
      }
      for (const avatar of avatars.values()) {
        try { avatar.dispose(); } catch (error) { report(error); }
      }
      avatars.clear();
      reactions.clear();
    },
  };
}
