import { Vector3, type Object3D } from 'three';
import { startOf } from '../../../shared/encounter';
import type { CaseFile, Location, Phase, RelativeAction, Setting, StudentAction } from '../../../shared/types';
import { animate, ease, playEffect, route } from './effects';
import type { createPatient } from './patient';
import type { createRelatives } from './relatives';
import {
  clinicEntryRoute, corridorThreshold, frames, hallwayStartFor, mirrorComfortGesture, openDoorAngle, relativeRoute,
  relativeSpot, roomFrames, wardWalkIn, type Frame, type Place,
} from './layout';
import type { createRoom } from './room';

const frame = (x: number, y: number, z: number, tx: number, ty: number, tz: number): Frame =>
  ({ position: new Vector3(x, y, z), target: new Vector3(tx, ty, tz) });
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
  const visible = new Set<string>();
  let hallwayApproach = place === 'hallway';
  const slots = c.record.relatives.map(relative => relative.id);
  let queue = Promise.resolve();
  let scheduled = false;
  let roomView = waiting ? frames.clinicDoor : roomFrames[setting];
  let enteringPatient = false;
  let walkingThroughDoor = false;
  let standing = false;
  const door = room.door;
  const limp = c.symptoms.includes('limp');

  const tween = (ms: number, update: (progress: number) => void) => animate(ms, signal, frozen, update);
  const sound = (kind: 'knock' | 'hygiene') => playEffect(context, kind, signal);
  function enqueue(work: () => Promise<void>) {
    queue = queue.then(async () => {
      if (!signal.aborted) await work();
    }).catch(error => console.warn('[scene] Encounter animation failed', error));
    return queue;
  }
  function setView(next: Frame) {
    view.position.copy(next.position);
    view.target.copy(next.target);
  }
  function viewTo(next: Frame, ms: number) {
    const from = { position: view.position.clone(), target: view.target.clone() };
    return tween(ms, t => {
      const progress = ease(t);
      view.position.lerpVectors(from.position, next.position, progress);
      view.target.lerpVectors(from.target, next.target, progress);
    });
  }
  function doorTo(angle: number) {
    const from = door.rotation.y;
    return tween(360, t => { room.setDoorAngle(from + (angle - from) * ease(t)); });
  }
  function showPatient() {
    if (patientArmature) patientArmature.visible = place === 'room' && !waiting && phase !== 'ended';
  }
  const slotOf = (id: string) => Math.max(0, slots.indexOf(id));
  const spot = (id: string) => relativeSpot(place, setting, slotOf(id));
  function faceViewer(armature: Object3D, eye = view.position) {
    armature.rotation.y = Math.atan2(eye.x - armature.position.x, eye.z - armature.position.z);
  }
  function showRelative(id: string, at: Vector3, eye?: Vector3) {
    const actor = relatives.armature(id);
    if (!actor) return;
    actor.position.copy(at);
    faceViewer(actor, eye);
    actor.visible = true;
    visible.add(id);
    relatives.refreshGaze();
  }
  function hideRelative(id: string) {
    const actor = relatives.armature(id);
    if (actor) actor.visible = false;
    visible.delete(id);
  }
  function placeRelatives(eye?: Vector3) {
    for (const id of visible) hideRelative(id);
    if (place === 'door' || place !== wantedPlace || phase === 'ended') return;
    for (const id of wanted) showRelative(id, place === 'hallway' && hallwayApproach ? hallwayStartFor(slotOf(id)) : spot(id), eye);
  }
  function placeAt(next: Place, nextFrame?: Frame) {
    place = next;
    room.setWardInterior(next === 'room');
    setView(nextFrame ?? (next === 'room' ? roomView : frames[next]));
    showPatient();
    placeRelatives();
  }
  async function crossfade(next: Place) {
    if (next === place) return;
    try {
      await tween(145, t => { fade.style.opacity = String(t); });
      if (signal.aborted) return;
      room.setDoorAngle(0);
      placeAt(next);
      await tween(155, t => { fade.style.opacity = String(1 - t); });
    } finally {
      if (!signal.aborted) fade.style.opacity = '0';
    }
  }
  async function enter() {
    if (place === 'hallway' && wantedPlace === 'door') return crossfade('door');
    if (place !== 'door' || wantedPlace !== 'room') return;
    await doorTo(openDoorAngle);
    if (signal.aborted) return;
    if (wantedPlace !== 'room') {
      await doorTo(0);
      return;
    }
    place = 'room';
    room.setWardInterior(true);
    showPatient();
    placeRelatives(roomView.position);
    const walk = wardWalkIn(view.position, roomView.position);
    const startTarget = view.target.clone();
    const direction = new Vector3();
    walkingThroughDoor = true;
    try {
      await tween(3000, t => {
        const progress = ease(t);
        walk.getPointAt(progress, view.position);
        walk.getTangentAt(progress, direction);
        view.target.copy(view.position).addScaledVector(direction, 2.3);
        view.target.lerp(startTarget, 1 - Math.min(1, progress * 9));
        view.target.lerp(roomView.target, ease(Math.max(0, (progress - 0.42) / 0.58)));
      });
    } finally {
      walkingThroughDoor = false;
    }
    if (!signal.aborted) {
      setView(roomView);
      await doorTo(0);
    }
  }
  async function patientEnter() {
    if (!waiting || setting !== 'desk') return;
    window.clearTimeout(knock);
    if (place !== 'room') await crossfade('room');
    if (signal.aborted) return;
    sound('knock');
    await tween(330, () => {});
    await doorTo(openDoorAngle);
    if (signal.aborted) return;
    waiting = false;
    enteringPatient = true;
    const walk = route(clinicEntryRoute);
    patient?.startEntry(corridorThreshold);
    showPatient();
    const lookFrom = view.target.clone();
    const lookTo = roomFrames.desk.target.clone();
    lookTo.y += standing ? 0.14 : 0;
    try {
      const closeBehind = tween(1450, t => {
        room.setDoorAngle(openDoorAngle * (1 - ease(Math.max(0, (t - 0.64) / 0.36))));
      });
      await Promise.all([closeBehind, tween(limp ? 3650 : 2920, t => {
        const progress = Math.max(0, Math.min(1, t - (limp ? Math.sin(t * Math.PI * 14) * 0.009 : 0)));
        const step = walk(progress);
        patient?.stepEntry(step.position, step.yaw, t);
        view.target.lerpVectors(lookFrom, lookTo, ease(Math.max(0, (t - 0.20) / 0.80)));
      })]);
    } finally {
      if (!signal.aborted) {
        room.setDoorAngle(0);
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
    const walk = route(points);
    showRelative(id, points[0]);
    try {
      await tween(ms, t => {
        const step = walk(t);
        actor.position.copy(step.position);
        actor.position.y += Math.abs(Math.sin(t * Math.PI * (ms / 200))) * Math.sin(t * Math.PI) * 0.035;
        relatives.setStride(id, t * Math.PI * (ms / 200), Math.min(1, t * 8, (1 - t) * 8));
        const heading = t < 0.86 || depart ? step.yaw
          : Math.atan2(view.position.x - actor.position.x, view.position.z - actor.position.z);
        const angle = heading - actor.rotation.y;
        actor.rotation.y += Math.atan2(Math.sin(angle), Math.cos(angle)) * 0.24;
      });
      if (signal.aborted) return;
      actor.position.copy(points[points.length - 1]);
      if (depart) hideRelative(id);
      else faceViewer(actor);
    } finally {
      relatives.setStride(id, 0, 0);
    }
  }
  async function relativeAction(id: string, action: RelativeAction) {
    if (action === 'leave_room' || action === 'return') return; // Phase updates own who enters and leaves.
    const actor = relatives.armature(id);
    if (!actor || !visible.has(id) || !wanted.has(id)) return;
    if (action === 'comfort_patient') {
      relatives.avatar(id)?.playGesture('side', 1.25, mirrorComfortGesture(place, setting, slotOf(id)), 320);
      return;
    }
    const from = actor.position.clone();
    const to = spot(id).add(new Vector3(0, 0, 0.10 * Math.sign(view.position.z - from.z)));
    await moveRelative(id, [from, to], 680);
  }
  async function sync() {
    if (wantedPlace === 'room' && place === 'door') await enter();
    else await crossfade(wantedPlace);
    if (signal.aborted) return;
    showPatient();
    if (phase === 'conversation' && place === 'room' && waiting) await patientEnter();
    if (signal.aborted) return;
    if (place !== 'room' || phase === 'ended') {
      placeRelatives();
      return;
    }
    const departures = [...visible].filter(id => !wanted.has(id));
    const arrivals = [...wanted].filter(id => !visible.has(id) && relatives.has(id));
    if (!departures.length && !arrivals.length) return;
    await doorTo(openDoorAngle);
    if (signal.aborted) return;
    for (const id of departures) {
      const actor = relatives.armature(id);
      if (actor && !wanted.has(id)) await moveRelative(id, relativeRoute(setting, actor.position.clone()).reverse(), 2400, true);
      if (signal.aborted || wantedPlace !== 'room') break;
    }
    for (const id of arrivals) {
      if (signal.aborted || wantedPlace !== 'room') break;
      if (wanted.has(id)) await moveRelative(id, relativeRoute(setting, spot(id)), 2400);
    }
    if (!signal.aborted) await doorTo(0);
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
        if (nextStanding === standing) return;
        standing = nextStanding;
        if (place !== 'room') return;
        const base = waiting ? frames.clinicDoor : roomFrames[setting];
        const next = { position: base.position.clone(), target: base.target.clone() };
        next.position.y += standing ? 0.35 : 0;
        next.target.y += standing ? 0.14 : 0;
        roomView = next;
        return viewTo(next, 590);
      });
      default: return Promise.resolve();
    }
  }
  placeAt(place);

  return {
    view,
    get place() { return place; },
    get relativesPresent() { return [...visible].filter(id => wanted.has(id)); },
    get activeSpeaker() { return start.persona; },
    get wideView() { return waiting || enteringPatient || visible.size > 0; },
    get patientVisible() { return !!patientArmature?.visible; },
    get canFramePatient() {
      return !!patientArmature?.visible && wantedPlace === 'room' && !walkingThroughDoor && !enteringPatient && !patient?.moving;
    },
    ready() {
      placeRelatives();
      if (hallwayApproach) void enqueue(async () => {
        try {
          if (place === 'hallway' && wantedPlace === 'hallway') {
            for (const id of wanted) await moveRelative(id, [hallwayStartFor(slotOf(id)), spot(id)], 1500);
          }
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
        && [...present].every(id => wanted.has(id)) && !resetWaiting) return;
      if (resetWaiting) {
        waiting = true;
        roomView = frames.clinicDoor;
        void enqueue(async () => {
          if (!waiting || phase !== 'waiting_patient') return;
          room.setDoorAngle(0);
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
  };
}
