import { Vector3 } from 'three';

export const ease = (progress: number) => progress * progress * (3 - 2 * progress);

export function animate(
  duration: number, signal: AbortSignal, frozen: () => boolean, update: (progress: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return resolve();
    let previous = performance.now();
    let elapsed = 0;
    let frame = 0;
    const finish = () => {
      cancelAnimationFrame(frame);
      signal.removeEventListener('abort', finish);
      resolve();
    };
    const step = (now: number) => {
      if (!frozen()) elapsed += Math.min(100, Math.max(0, now - previous));
      previous = now;
      try {
        update(Math.min(1, elapsed / duration));
      } catch (error) {
        signal.removeEventListener('abort', finish);
        reject(error);
        return;
      }
      if (elapsed >= duration) finish();
      else frame = requestAnimationFrame(step);
    };
    signal.addEventListener('abort', finish, { once: true });
    frame = requestAnimationFrame(step);
  });
}

export function route(points: Vector3[]) {
  const lengths = points.slice(1).map((point, i) => point.distanceTo(points[i]));
  const total = lengths.reduce((sum, length) => sum + length, 0);
  const position = new Vector3();
  return (progress: number) => {
    let distance = total * progress;
    let segment = 0;
    while (segment < lengths.length - 1 && distance > lengths[segment]) distance -= lengths[segment++];
    const from = points[segment];
    const to = points[segment + 1];
    const yaw = Math.atan2(to.x - from.x, to.z - from.z);
    position.lerpVectors(from, to, lengths[segment] ? Math.min(1, distance / lengths[segment]) : 1);
    return { position, yaw };
  };
}

export function playEffect(context: AudioContext, kind: 'knock' | 'hygiene', signal: AbortSignal) {
  const start = () => {
    if (signal.aborted || context.state !== 'running') return;
    const now = context.currentTime;
    function noise(at: number, duration: number, frequency: number, volume: number, rubbing = false) {
      const buffer = context.createBuffer(1, Math.ceil(context.sampleRate * duration), context.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < data.length; i++) {
        const texture = rubbing ? 0.5 + 0.35 * Math.sin(i / context.sampleRate * 31) : 1;
        data[i] = (Math.random() * 2 - 1) * texture;
      }
      const source = context.createBufferSource();
      source.buffer = buffer;
      const filter = context.createBiquadFilter();
      filter.type = rubbing ? 'bandpass' : 'lowpass';
      filter.frequency.value = frequency;
      const gain = context.createGain();
      gain.gain.setValueAtTime(0.001, at);
      gain.gain.exponentialRampToValueAtTime(volume, at + (rubbing ? 0.12 : 0.009));
      gain.gain.exponentialRampToValueAtTime(0.001, at + duration);
      source.connect(filter).connect(gain).connect(context.destination);
      const cancel = () => source.stop();
      source.onended = () => {
        signal.removeEventListener('abort', cancel);
        source.disconnect();
        filter.disconnect();
        gain.disconnect();
      };
      source.start(at);
      signal.addEventListener('abort', cancel, { once: true });
    }
    if (kind === 'knock') {
      for (let i = 0; i < 3; i++) noise(now + i * 0.14, 0.095, 235 - i * 19, 0.68 - i * 0.11);
    } else {
      noise(now, 0.18, 3300, 0.13);
      noise(now + 0.16, 1.34, 1150, 0.10, true);
    }
  };
  void (context.state === 'running' ? Promise.resolve() : context.resume()).then(start).catch(error => {
    console.warn('[scene] Sound effect failed', error);
  });
}
