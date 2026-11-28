import { bus } from '../bus';

const COOLDOWN_MS = 4000;
const TONE_SECONDS = 0.12;

export function createHintSound(audio: AudioContext | undefined, signal: AbortSignal): () => void {
  if (!audio) return () => {};
  const context = audio;
  const relativesSpeaking = new Set<string>();
  let patientSpeaking = false;
  let pending = false;
  let timer = 0;
  let lastPlayedAt = -Infinity;
  let activeTones: { oscillator: OscillatorNode; gain: GainNode }[] = [];

  function stopTones() {
    for (const { oscillator, gain } of activeTones) {
      oscillator.stop();
      gain.disconnect();
    }
    activeTones = [];
  }

  function play() {
    const start = context.currentTime;
    activeTones = [880, 1320].map((frequency, index) => {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      const from = start + index * (TONE_SECONDS + 0.02);
      const to = from + TONE_SECONDS;
      oscillator.type = 'sine';
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(0, from);
      gain.gain.linearRampToValueAtTime(0.15, from + 0.01);
      gain.gain.linearRampToValueAtTime(0, to);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.onended = () => {
        oscillator.disconnect();
        gain.disconnect();
        activeTones = activeTones.filter(tone => tone.oscillator !== oscillator);
      };
      oscillator.start(from);
      oscillator.stop(to);
      return { oscillator, gain };
    });
  }

  function schedule() {
    window.clearTimeout(timer);
    if (patientSpeaking || relativesSpeaking.size) {
      stopTones();
      return;
    }
    if (!pending) return;
    // Defer to let speech events from the same turn settle before starting a tone.
    timer = window.setTimeout(() => {
      if (signal.aborted || context.state !== 'running') return;
      lastPlayedAt = performance.now();
      pending = false;
      play();
    }, Math.max(0, Math.ceil(lastPlayedAt + COOLDOWN_MS - performance.now())));
  }

  const unsubscribe = [
    bus.on('patient:speaking', ({ speaking }) => {
      patientSpeaking = speaking;
      schedule();
    }),
    bus.on('relative:speaking', ({ relative, speaking }) => {
      if (speaking) relativesSpeaking.add(relative);
      else relativesSpeaking.delete(relative);
      schedule();
    }),
  ];
  context.addEventListener('statechange', schedule, { signal });
  signal.addEventListener('abort', () => {
    window.clearTimeout(timer);
    stopTones();
    unsubscribe.forEach(off => off());
  }, { once: true });

  return () => {
    pending = true;
    schedule();
  };
}

// Training mistakes: one short, low, quiet beep right away (unlike the hint chime, it does not wait for speech to end).
export function createMistakeBeep(audio: AudioContext | undefined, signal: AbortSignal): () => void {
  if (!audio) return () => {};
  const context = audio;
  let lastPlayedAt = -Infinity;
  return () => {
    if (signal.aborted || context.state !== 'running' || performance.now() - lastPlayedAt < 1500) return;
    lastPlayedAt = performance.now();
    const start = context.currentTime;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = 'triangle';
    oscillator.frequency.setValueAtTime(520, start);
    oscillator.frequency.linearRampToValueAtTime(380, start + 0.16);
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(0.12, start + 0.01);
    gain.gain.linearRampToValueAtTime(0, start + 0.18);
    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.onended = () => { oscillator.disconnect(); gain.disconnect(); };
    oscillator.start(start);
    oscillator.stop(start + 0.2);
  };
}
