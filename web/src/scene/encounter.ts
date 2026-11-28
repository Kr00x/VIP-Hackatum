import { CatmullRomCurve3, Vector3, type Object3D } from 'three';
import { startOf } from '../../../shared/encounter';
import type { CaseFile, Location, Phase, RelativeAction, Setting, StudentAction } from '../../../shared/types';
import { animate, ease, playEffect, route } from './effects';
import type { createPatient } from './patient';
import type { createRelatives } from './relatives';
import { corridorThreshold, doorPosition, type createRoom } from './room';

type Place = Location | 'door';
type Frame = { position: Vector3; target: Vector3 };
const frame = (x: number, y: number, z: number, tx: number, ty: number, tz: number): Frame =>
  ({ position: new Vector3(x, y, z), target: new Vector3(tx, ty, tz) });
const roomFrames = {
  bed: frame(0.63, 1.54, 2.22, -0.16, 1.34, -0.36),
  desk: frame(0.28, 1.34, 2.35, -0.08, 1.14, -0.12),
};
const frames = {
  door: frame(-1.97, 1.59, -5.64, -1.73, 1.48, -2.82),
  hallway: frame(-5.6, 1.60, -5.06, -2.7, 1.42, -3.95),
  aside: frame(14.36, 1.60, 2.10, 14.0, 1.28, -0.68),
  clinicDoor: frame(0.28, 1.34, 2.35, -0.88, 1.32, -0.60),
};
const hallwayStart = new Vector3(-0.42, 0, -4.24);
const hallwaySpot = new Vector3(-3.53, 0, -4.38);
const asideSpot = new Vector3(14.57, 0, -0.45);
const patientChair = new Vector3();
const wardAisle = new Vector3(-1.76, 0, -1.48);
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
    return tween(360, t => { door.rotation.y = from + (angle - from) * ease(t); });
  }
  function showPatient() {
    if (patientArmature) patientArmature.visible = place === 'room' && !waiting && phase !== 'ended';
  }
  function spot(id: string) {
    const slot = Math.max(0, slots.indexOf(id));
    const side = slot % 2 === 0 ? 1 : -1;
    const row = Math.floor(slot / 2) * 0.55;
    if (place === 'hallway') return hallwaySpot.clone().add(new Vector3(row, 0, -0.55 * slot));
    if (place === 'aside') return asideSpot.clone().add(new Vector3(-1.1 * slot, 0, -row));
    return setting === 'bed'
      ? new Vector3(side > 0 ? 0.91 : -1.38, 0, -0.43 - row)
      : new Vector3(side * 0.91, 0, -0.51 - row);
  }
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
    for (const id of wanted) showRelative(id, hallwayApproach ? hallwayStart : spot(id), eye);
  }
  function placeAt(next: Place, nextFrame?: Frame) {
    place = next;
    setView(nextFrame ?? (next === 'room' ? roomView : frames[next]));
    showPatient();
    placeRelatives();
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
    if (place === 'hallway' && wantedPlace === 'door') return crossfade('door');
    if (place !== 'door' || wantedPlace !== 'room') return;
    await doorTo(-1.75);
    if (signal.aborted) return;
    if (wantedPlace !== 'room') {
      await doorTo(0);
      return;
    }
    place = 'room';
    showPatient();
    placeRelatives(roomView.position);
    const walk = new CatmullRomCurve3([
      view.position.clone(), new Vector3(doorPosition.x, 1.62, doorPosition.z),
      new Vector3(wardAisle.x, 1.62, wardAisle.z), new Vector3(-1.98, 1.61, 0.55),
      new Vector3(-1.45, 1.57, 1.88), roomView.position,
    ]);
    const startTarget = view.target.clone();
    const direction = new Vector3();
    await tween(3000, t => {
      const progress = ease(t);
      walk.getPointAt(progress, view.position);
      walk.getTangentAt(progress, direction);
      view.target.copy(view.position).addScaledVector(direction, 2.3);
      view.target.lerp(startTarget, 1 - Math.min(1, progress * 9));
      view.target.lerp(roomView.target, ease(Math.max(0, (progress - 0.42) / 0.58)));
    });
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
  function relativePath(at: Vector3) {
    const path = [corridorThreshold, doorPosition, wardAisle];
    if (at.x > -0.7) path.push(new Vector3(at.x, 0, -1.48));
    path.push(at);
    return path;
  }
  async function relativeAction(id: string, action: RelativeAction) {
    if (action === 'leave_room' || action === 'return') return; // Phase updates own who enters and leaves.
    const actor = relatives.armature(id);
    if (!actor || !visible.has(id) || !wanted.has(id)) return;
    if (action === 'comfort_patient') {
      relatives.avatar(id)?.playGesture('side', 1.25, true, 320);
      return;
    }
    const from = actor.position.clone();
    const to = from.clone().lerp(new Vector3(view.position.x, 0, view.position.z), 0.10);
    to.x = from.x;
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
    await doorTo(-1.75);
    if (signal.aborted) return;
    for (const id of departures) {
      const actor = relatives.armature(id);
      if (actor && !wanted.has(id)) await moveRelative(id, relativePath(actor.position.clone()).reverse(), 2050, true);
      if (signal.aborted || wantedPlace !== 'room') break;
    }
    for (const id of arrivals) {
      if (signal.aborted || wantedPlace !== 'room') break;
      if (wanted.has(id)) await moveRelative(id, relativePath(spot(id)), 2050);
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
    get wideView() { return waiting || enteringPatient; },
    get patientVisible() { return !!patientArmature?.visible; },
    ready() {
      placeRelatives();
      if (hallwayApproach) void enqueue(async () => {
        try {
          if (place === 'hallway' && wantedPlace === 'hallway') {
            for (const id of wanted) await moveRelative(id, [hallwayStart, spot(id)], 1700);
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
  };
}
