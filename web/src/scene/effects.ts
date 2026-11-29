import { CanvasTexture, Group, Mesh, MeshBasicMaterial, Object3D, PlaneGeometry, Vector3 } from 'three';

export function createContactShadows(room: Group) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ink = canvas.getContext('2d');
  if (!ink) return;
  const gradient = ink.createRadialGradient(32, 32, 0, 32, 32, 31);
  gradient.addColorStop(0, 'rgba(255,255,255,1)');
  gradient.addColorStop(0.42, 'rgba(255,255,255,0.68)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  ink.fillStyle = gradient;
  ink.fillRect(0, 0, 64, 64);
  const texture = new CanvasTexture(canvas);

  function add(parent: Group, x: number, z: number, width: number, length: number, opacity: number) {
    const decal = new Mesh(new PlaneGeometry(width, length), new MeshBasicMaterial({
      map: texture, color: 0x20272b, opacity, transparent: true, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
    }));
    decal.name = 'Contact shadow';
    decal.rotation.x = -Math.PI / 2;
    decal.position.set(x, 0.009, z);
    parent.add(decal);
    return decal;
  }

  type Foot = { bone: Object3D; decal: ReturnType<typeof add> };
  const actors = new Map<Object3D, Foot[]>();
  const point = new Vector3();

  // Update the decals as part of the scene graph so the positions match the
  // latest pose, including avatars animated separately by TalkingHead.
  class FootShadows extends Group {
    override updateMatrixWorld(force?: boolean) {
      for (const feet of actors.values()) {
        for (const { bone, decal } of feet) {
          bone.getWorldPosition(point);
          let visible = point.y < 0.24;
          for (let ancestor: Object3D | null = bone; ancestor && visible; ancestor = ancestor.parent) {
            visible = ancestor.visible;
          }
          decal.visible = visible;
          if (!visible) continue;
          decal.position.x = point.x;
          decal.position.z = point.z;
          decal.material.opacity = 0.52 * (1 - Math.max(0, point.y - 0.06) / 0.18);
        }
      }
      super.updateMatrixWorld(force);
    }
  }
  const feet = new FootShadows();
  feet.name = 'Avatar contact shadows';
  room.add(feet);

  function track(root: Object3D) {
    if (root === room || actors.has(root) || !root.getObjectByName('Hips')) return;
    const shadows = ['Left', 'Right'].flatMap(side => {
      const bone = root.getObjectByName(side + 'Foot');
      if (!bone) return [];
      const decal = add(feet, 0, 0, 0.35, 0.39, 0.52);
      decal.visible = false;
      return [{ bone, decal }];
    });
    if (shadows.length) actors.set(root, shadows);
  }

  function release(root: Object3D) {
    for (const { decal } of actors.get(root) ?? []) {
      decal.removeFromParent();
      decal.geometry.dispose();
      decal.material.dispose();
    }
    actors.delete(root);
  }

  const onAdd = ({ child }: { child: Object3D }) => track(child);
  const onRemove = ({ child }: { child: Object3D }) => release(child);
  let scene: Object3D | null = null;
  function attach() {
    scene = room.parent;
    scene?.children.forEach(track);
    scene?.addEventListener('childadded', onAdd);
    scene?.addEventListener('childremoved', onRemove);
  }
  function detach() {
    scene?.removeEventListener('childadded', onAdd);
    scene?.removeEventListener('childremoved', onRemove);
    actors.forEach((_, root) => release(root));
    scene = null;
  }
  room.addEventListener('added', attach);
  room.addEventListener('removed', detach);
  return {
    add,
    dispose() {
      room.removeEventListener('added', attach);
      room.removeEventListener('removed', detach);
      detach();
      texture.dispose();
    },
  };
}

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
