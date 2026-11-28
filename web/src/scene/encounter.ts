import { Vector3, type Object3D } from 'three';
import { startOf } from '../../../shared/encounter';
import type { CaseFile, Location, Phase, Posture, RelativeAction, Setting, StudentAction, Zone } from '../../../shared/types';
import { animate, ease, playEffect, route } from './effects';
import type { createPatient } from './patient';
import type { createRelatives } from './relatives';
import { corridorThreshold, doorPosition, type createRoom } from './room';

type Place = Location | 'door';
type Frame = { position: Vector3; target: Vector3 };
const frame = (x: number, y: number, z: number, tx: number, ty: number, tz: number): Frame =>
  ({ position: new Vector3(x, y, z), target: new Vector3(tx, ty, tz) });
const roomFrames = {
  bed: frame(1.22, 1.27, 1.92, -0.17, 1.14, -0.13),
  desk: frame(0.28, 1.27, 2.12, 0, 0.96, 0),
};
const frames = {
  door: frame(-1.97, 1.59, -5.64, -1.73, 1.48, -2.82),
  hallway: frame(-5.6, 1.60, -5.06, -2.7, 1.42, -3.95),
  aside: frame(14.36, 1.60, 2.10, 14.0, 1.28, -0.68),
  threshold: frame(doorPosition.x, 1.64, -3.3, doorPosition.x, 1.56, -1.5),
  inside: frame(-1.75, 1.64, 0.6, -0.05, 1.2, -0.05),
  clinicDoor: frame(0.28, 1.27, 2.12, -0.88, 1.09, -0.60),
};
const hallwayStart = new Vector3(-0.42, 0, -4.24);
const hallwaySpot = new Vector3(-3.53, 0, -4.38);
const asideSpot = new Vector3(14.57, 0, -0.45);
const patientChair = new Vector3();
const placeOf = (phase: Phase, location: Location): Place => phase === 'outside_door' ? 'door' : location;

export function createEncounter(
  c: CaseFile, setting: Setting, room: ReturnType<typeof createRoom>, context: AudioContext,
  patient: ReturnType<typeof createPatient> | undefined, patientArmature: Object3D | undefined,
  relatives: ReturnType<typeof createRelatives>, fade: HTMLElement, frozen: () => boolean, signal: AbortSignal,
) {
  const start = startOf(c);
  const waitingAtStart = start.phase === 'waiting_patient' && setting === 'desk';
  const view = frame(0, 0, 0, 0, 0, 0);
  let place = placeOf(start.phase, start.location);
  let phase = start.phase;
  let wantedPlace = place;
  let wanted = new Set(start.relativesPresent);
  let waiting = waitingAtStart;
  let waited = false;
  let knock = 0;
  let active = start.persona;
  let localSpeaker: string | undefined;
  let visible: string | undefined;
  let movingRelative = false;
  let hallwayApproach = place === 'hallway';
  const outside = new Set<string>();
  let queue = Promise.resolve();
  let scheduled = false;
  let busy = 0;
  let roomView = waiting ? frames.clinicDoor : roomFrames[setting];
  let atRoomDoor = false;
  let enteringPatient = false;
  let standing = false;
  let lastZone: Zone | undefined;
  const door = room.door;
  const limp = c.symptoms.includes('limp');

  const tween = (ms: number, update: (progress: number) => void) => animate(ms, signal, frozen, update);
  const sound = (kind: 'knock' | 'hygiene') => playEffect(context, kind, signal);
  function enqueue(work: () => Promise<void>) {
    busy++;
    queue = queue.then(async () => {
      if (!signal.aborted) await work();
    }).catch(error => console.warn('[scene] Encounter animation failed', error)).finally(() => {
      busy--;
      if (!busy && !signal.aborted) {
        try { placeRelative(); }
        catch (error) { console.warn('[scene] Relative placement failed', error); }
      }
    });
    return queue;
  }
  function setView(next: Frame) {
    view.position.copy(next.position);
    view.target.copy(next.target);
  }
  function viewTo(next: Frame, ms: number, bob = false) {
    const from = { position: view.position.clone(), target: view.target.clone() };
    return tween(ms, t => {
      const progress = ease(t);
      view.position.lerpVectors(from.position, next.position, progress);
      if (bob) view.position.y += Math.sin(t * Math.PI * 6) * Math.sin(Math.PI * t) * 0.024;
      view.target.lerpVectors(from.target, next.target, progress);
    });
  }
  function doorTo(angle: number) {
    const from = door.rotation.y;
    return tween(360, t => { door.rotation.y = from + (angle - from) * ease(t); });
  }
  function showPatient() {
    if (patientArmature) patientArmature.visible = place === 'room' && !waiting && !patient?.departed;
  }
  function spot() {
    if (place === 'hallway') return hallwaySpot;
    if (place === 'aside') return asideSpot;
    // Bed: far side of the bed near the head end, so she never stands between the door / bedside camera and the patient.
    return setting === 'bed' ? new Vector3(1.02, 0, 0.35) : new Vector3(0.67, 0, -0.69);
  }
  function faceViewer(armature: Object3D) {
    armature.rotation.y = Math.atan2(view.position.x - armature.position.x, view.position.z - armature.position.z);
  }
  function chooseRelative() {
    if (place === 'door' || phase === 'ended') return undefined;
    return [localSpeaker, active, visible, ...wanted].find(id => id && wanted.has(id) && relatives.has(id));
  }
  function showRelative(id: string | undefined, at?: Vector3) {
    if (visible !== id) {
      const previous = visible && relatives.armature(visible);
      if (previous) previous.visible = false;
      visible = id;
      relatives.refreshGaze();
    }
    const actor = id && relatives.armature(id);
    if (actor) {
      if (at) actor.position.copy(at);
      faceViewer(actor);
      actor.visible = true;
    }
  }
  function placeRelative() {
    if (movingRelative) return;
    const next = chooseRelative();
    if (next !== visible) showRelative(next, hallwayApproach ? hallwayStart : spot());
  }
  function placeAt(next: Place, nextFrame?: Frame) {
    place = next;
    setView(nextFrame ?? (next === 'room' ? roomView : frames[next]));
    showPatient();
    showRelative(chooseRelative(), hallwayApproach ? hallwayStart : spot());
  }
  async function crossfade(next: Place) {
    if (next === place) return;
    try {
      await tween(145, t => { fade.style.opacity = String(t); });
      if (signal.aborted) return;
      door.rotation.y = 0;
      placeAt(next);
      await tween(155, t => { fade.style.opacity = String(1 - t); });
    } finally {
      if (!signal.aborted) fade.style.opacity = '0';
    }
  }
  async function enter() {
    if (place === 'hallway') return crossfade('door');
    if (place !== 'door') return;
    await doorTo(-1.75);
    if (signal.aborted) return;
    // Let the furniture and patient appear through the open door before crossing it.
    if (patientArmature && !waiting && !patient?.departed) patientArmature.visible = true;
    await viewTo(frames.threshold, 660, true);
    if (signal.aborted) return;
    place = 'room';
    roomView = frames.inside;
    atRoomDoor = true;
    standing = true;
    placeRelative();
    await viewTo(roomView, 870, true);
    if (!signal.aborted) await doorTo(0);
  }
  async function patientEnter() {
    if (!waiting || setting !== 'desk') return;
    window.clearTimeout(knock);
    if (place !== 'room') await crossfade('room');
    if (signal.aborted) return;
    sound('knock');
    await tween(330, () => {});
    await doorTo(-1.75);
    if (signal.aborted) return;
    waiting = false;
    enteringPatient = true;
    const walk = route([corridorThreshold, doorPosition, new Vector3(-0.96, 0, -1.08), patientChair]);
    patient?.startEntry(corridorThreshold);
    showPatient();
    const lookFrom = view.target.clone();
    const lookTo = roomFrames.desk.target.clone();
    lookTo.y += standing ? 0.14 : 0;
    try {
      const closeBehind = tween(1450, t => {
        door.rotation.y = -1.75 * (1 - ease(Math.max(0, (t - 0.64) / 0.36)));
      });
      await Promise.all([closeBehind, tween(limp ? 3650 : 2920, t => {
        const progress = Math.max(0, Math.min(1, t - (limp ? Math.sin(t * Math.PI * 14) * 0.009 : 0)));
        const step = walk(progress);
        patient?.stepEntry(step.position, step.yaw, t);
        view.target.lerpVectors(lookFrom, lookTo, ease(Math.max(0, (t - 0.20) / 0.80)));
      })]);
    } finally {
      if (!signal.aborted) {
        door.rotation.y = 0;
        patient?.finishEntry();
        roomView = { position: view.position.clone(), target: lookTo };
        enteringPatient = false;
      }
    }
    if (!signal.aborted) await tween(430, () => {});
  }
  async function moveRelative(id: string, points: Vector3[], ms: number, depart = false) {
    const actor = relatives.armature(id);
    if (!actor) return;
    movingRelative = true;
    const walk = route(points);
    showRelative(id, points[0]);
    try {
      await tween(ms, t => {
        const step = walk(t);
        actor.position.copy(step.position);
        actor.position.y += Math.abs(Math.sin(t * Math.PI * (ms / 200))) * Math.sin(t * Math.PI) * 0.035;
        relatives.setStride(t * Math.PI * (ms / 200), Math.min(1, t * 8, (1 - t) * 8));
        const heading = t < 0.86 || depart ? step.yaw
          : Math.atan2(view.position.x - actor.position.x, view.position.z - actor.position.z);
        const angle = heading - actor.rotation.y;
        actor.rotation.y += Math.atan2(Math.sin(angle), Math.cos(angle)) * 0.24;
      });
      if (signal.aborted) return;
      actor.position.copy(points[points.length - 1]);
      if (depart) showRelative(undefined);
      else faceViewer(actor);
    } finally {
      movingRelative = false;
      relatives.setStride(0, 0);
    }
  }
  async function relativeAction(id: string, action: RelativeAction) {
    if (action === 'leave_room') {
      outside.add(id);
      wanted.delete(id);
      const actor = relatives.armature(id);
      if (place !== 'room' || visible !== id || !actor) return placeRelative();
      await doorTo(-1.75);
      if (signal.aborted) return;
      await moveRelative(id, [actor.position.clone(), new Vector3(-1.40, 0, -1.94), doorPosition, corridorThreshold], 1550, true);
      if (signal.aborted) return;
      await doorTo(0);
      if (!signal.aborted) placeRelative();
    } else if (action === 'return') {
      outside.delete(id);
      wanted.add(id);
      if (place !== 'room' || visible === id || !relatives.has(id)) return placeRelative();
      await doorTo(-1.75);
      if (signal.aborted) return;
      await moveRelative(id, [corridorThreshold, doorPosition, new Vector3(-1.40, 0, -1.94), spot()], 1550);
      if (!signal.aborted) await doorTo(0);
    } else {
      const actor = relatives.armature(id);
      if (!actor || visible !== id) return;
      const from = actor.position.clone();
      const person = patientArmature?.position ?? patientChair;
      const to = action === 'comfort_patient' && place === 'room'
        ? new Vector3(person.x + (setting === 'bed' ? -0.62 : 0.61), 0, person.z - 0.18)
        : from.clone().lerp(new Vector3(view.position.x, 0, view.position.z), 0.19);
      await moveRelative(id, [from, to], 680);
      if (!signal.aborted && action === 'comfort_patient') relatives.avatar(id)?.playGesture('side', 1.25, true, 320);
    }
  }
  async function sync() {
    if (wantedPlace === 'room' && place === 'door') await enter();
    else await crossfade(wantedPlace);
    if (signal.aborted) return;
    if (phase === 'conversation' && place === 'room' && waiting) await patientEnter();
    if (signal.aborted) return;
    if (place === 'room' && visible && !wanted.has(visible)) await relativeAction(visible, 'leave_room');
    if (signal.aborted) return;
    const next = [...wanted].find(id => id !== visible && outside.has(id) && relatives.has(id));
    if (place === 'room' && next) await relativeAction(next, 'return');
    if (!signal.aborted) placeRelative();
  }
  function perform(action: StudentAction): Promise<void> {
    switch (action) {
      case 'knock': return enqueue(async () => {
        sound('knock');
        const y = view.position.y;
        const targetY = view.target.y;
        await tween(380, t => {
          const nod = Math.sin(Math.PI * t);
          view.position.y = y - 0.035 * nod;
          view.target.y = targetY - 0.075 * nod;
        });
      });
      case 'enter': return enqueue(enter);
      case 'call_in': return enqueue(patientEnter);
      case 'hand_hygiene': return enqueue(() => {
        sound('hygiene');
        return tween(1500, () => {});
      });
      case 'sit_down':
      case 'stand_up': return enqueue(async () => {
        const nextStanding = action === 'stand_up';
        if (nextStanding === standing && !atRoomDoor) return;
        standing = nextStanding;
        if (place !== 'room') return;
        atRoomDoor = false;
        const base = waiting ? frames.clinicDoor : roomFrames[setting];
        const next = { position: base.position.clone(), target: base.target.clone() };
        next.position.y += standing ? 0.35 : 0;
        next.target.y += standing ? 0.14 : 0;
        roomView = next;
        return viewTo(next, 590);
      });
      case 'ask_relative_out': return enqueue(async () => {
        const left = new Set([...wanted, ...(visible ? [visible] : [])]);
        const visibleAtStart = visible;
        for (const id of left) {
          wanted.delete(id);
          outside.add(id);
        }
        if (visibleAtStart) await relativeAction(visibleAtStart, 'leave_room');
      });
      case 'invite_relative_back': return enqueue(async () => {
        const ids = [...outside];
        for (const id of ids) wanted.add(id);
        const next = ids.find(id => relatives.has(id));
        if (next) await relativeAction(next, 'return');
        for (const id of ids) outside.delete(id);
      });
      case 'take_relative_aside':
      case 'move_somewhere_private': return enqueue(() => crossfade('aside'));
      case 'return_to_room': return enqueue(() => crossfade(wantedPlace === 'door' ? 'door' : 'room'));
      default: return Promise.resolve();
    }
  }
  placeAt(place);

  return {
    view,
    get place() { return place; },
    get visible() { return visible; },
    get activeSpeaker() { return active; },
    get wideView() { return waiting || enteringPatient || atRoomDoor; },
    get patientVisible() { return !!patientArmature?.visible; },
    /** Webcam distance moves the student in the room: close to the camera = at the bedside, far = by the door. */
    approach(zone: Zone, posture: Posture) {
      if (place !== 'room' || waiting || enteringPatient || setting !== 'bed' || zone === lastZone) return;
      if (zone !== 'bedside' && zone !== 'door') return;
      lastZone = zone;
      if (zone === 'bedside' && atRoomDoor) void enqueue(async () => {
        atRoomDoor = false;
        standing = !(posture === 'low' || posture === 'seated');
        const next = { position: roomFrames.bed.position.clone(), target: roomFrames.bed.target.clone() };
        if (standing) { next.position.y += 0.35; next.target.y += 0.14; }
        roomView = next;
        await viewTo(next, 900, true);
      });
      else if (zone === 'door' && !atRoomDoor) void enqueue(async () => {
        atRoomDoor = true;
        roomView = frames.inside;
        await viewTo(frames.inside, 900, true);
      });
    },
    ready() {
      placeRelative();
      if (hallwayApproach) void enqueue(async () => {
        try {
          const id = chooseRelative();
          if (place === 'hallway' && id) await moveRelative(id, [hallwayStart, hallwaySpot], 1700);
        } finally {
          hallwayApproach = false;
        }
      });
      if (waiting && !waited) {
        waited = true;
        knock = window.setTimeout(() => { if (waiting && phase === 'waiting_patient') sound('knock'); }, 3000);
        signal.addEventListener('abort', () => window.clearTimeout(knock), { once: true });
      }
    },
    setPhase(next: Phase, location: Location, ids: string[]) {
      const nextPlace = placeOf(next, location);
      const present = new Set(ids);
      const resetWaiting = next === 'waiting_patient' && setting === 'desk' && !waiting;
      if (next === phase && nextPlace === wantedPlace && present.size === wanted.size
        && [...present].every(id => wanted.has(id))
        && (busy > 0 || (place === nextPlace && !resetWaiting && visible === chooseRelative()))) return;
      if (resetWaiting) {
        waiting = true;
        roomView = frames.clinicDoor;
        void enqueue(async () => {
          if (!waiting || phase !== 'waiting_patient') return;
          door.rotation.y = 0;
          showPatient();
          if (place === 'room') await viewTo(roomView, 300);
        });
      }
      phase = next;
      wantedPlace = nextPlace;
      wanted = present;
      if (!scheduled) {
        scheduled = true;
        // The phase and action events can arrive in either order in the same bus dispatch.
        queueMicrotask(() => {
          scheduled = false;
          void enqueue(sync);
        });
      }
    },
    perform,
    patientEnter: () => enqueue(patientEnter),
    relativeAction: (id: string, action: RelativeAction) => enqueue(() => relativeAction(id, action)),
    setActive(id: string) {
      active = id;
      if (!busy) placeRelative();
    },
    setLocalSpeaker(id?: string) {
      localSpeaker = id;
      if (!busy) placeRelative();
    },
  };
}
