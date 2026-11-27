import type { NonverbalSignal, NonverbalState, Setting, SignalEvent, TrackingMode } from '../../../shared/types';
import { visionThresholds as config } from './thresholds';

export function emptyState(t: number, source: NonverbalState['source']): NonverbalState {
  return {
    t, source, mode: 'none', faceVisible: false, eyeContact: false,
    smile: 0, frown: 0, leaningIn: false, turnedAway: false, armsCrossed: false,
    zone: 'unknown', posture: 'unknown', head: { x: 0, y: 0, z: 1 },
  };
}

export function trackingMode(
  current: TrackingMode, setting: Setting, faceHeight: number | undefined, hasPose: boolean, fullBody: boolean,
): TrackingMode {
  if (fullBody) return 'far';
  if (faceHeight === undefined) return hasPose ? 'far' : 'none';
  if (faceHeight >= config.mode.nearFaceHeight) return 'near';
  if (faceHeight <= config.mode.farFaceHeight) return 'far';
  if (current !== 'none') return current;
  return setting === 'desk' ? 'near' : 'far';
}

function stableValue<T>(initial: T, holdMs: number) {
  let value = initial;
  let pending = initial;
  let since = 0;
  return {
    get value() { return value; },
    resetPending() { pending = value; },
    update(next: T, now: number): boolean {
      if (next !== pending) {
        pending = next;
        since = now;
      }
      if (next === value || now - since < holdMs) return false;
      value = next;
      return true;
    },
  };
}

export function createModeTracker() {
  return stableValue<TrackingMode>('none', config.timing.modeHoldMs);
}

export function createSignalTracker() {
  type SustainedSignal = Exclude<NonverbalSignal, 'nod'>;
  const signals = new Map<SustainedSignal, ReturnType<typeof stableValue<boolean>>>();
  const expressions = { smile: false, frown: false };

  return (state: NonverbalState, setting: Setting, now: number, resumed: boolean): SignalEvent[] => {
    for (const name of ['smile', 'frown'] as const) {
      const { expressionOn, expressionOff } = config.face;
      expressions[name] = state[name] >= (expressions[name] ? expressionOff : expressionOn);
    }
    const readings: Record<SustainedSignal, boolean> = {
      eye_contact: state.eyeContact,
      smile: expressions.smile,
      frown: expressions.frown,
      leaning_in: state.leaningIn,
      turned_away: state.turnedAway,
      arms_crossed: state.armsCrossed,
      at_door: state.zone === 'door',
      at_bedside: state.zone === 'bedside',
      eye_level: state.posture === 'low' || state.posture === 'seated',
      standing_over: setting === 'bed' && state.zone === 'bedside' && state.posture === 'standing',
    };

    const changes: SignalEvent[] = [];
    for (const signal of Object.keys(readings) as SustainedSignal[]) {
      let tracker = signals.get(signal);
      if (!tracker) {
        tracker = stableValue(false, config.timing.signalHoldMs);
        signals.set(signal, tracker);
      }
      if (resumed) tracker.resetPending();
      if (tracker.update(readings[signal], now)) {
        changes.push({ t: state.t, signal, on: tracker.value });
      }
    }
    return changes;
  };
}
