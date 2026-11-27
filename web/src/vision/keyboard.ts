import type { NonverbalState, Setting, Zone } from '../../../shared/types';
import { emptyState } from './signals';

const zones = { '1': 'door', '2': 'room', '3': 'bedside' } as const;
const toggles = {
  '4': 'eyeContact',
  '5': 'posture',
  '6': 'armsCrossed',
  '7': 'turnedAway',
} as const;

export function createKeyboard(opts: {
  readState: () => NonverbalState;
  nod: () => void;
  togglePreview: () => void;
}) {
  type Toggle = (typeof toggles)[keyof typeof toggles];
  const overrides: Partial<Pick<NonverbalState, Toggle>> = {};
  let zone: Zone | undefined;
  let smiling = false;

  function toggle<T extends Toggle>(key: T, value: NonverbalState[T]) {
    if (overrides[key] === undefined) overrides[key] = value;
    else delete overrides[key];
  }

  function keydown(event: KeyboardEvent) {
    if (event.defaultPrevented || event.repeat || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
    const target = event.target;
    if (target instanceof Element && target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return;

    const key = event.key.toLowerCase();
    if (key in zones) {
      const next = zones[key as keyof typeof zones];
      zone = zone === next ? undefined : next;
    } else if (key in toggles) {
      const state = opts.readState();
      switch (toggles[key as keyof typeof toggles]) {
        case 'eyeContact': toggle('eyeContact', !state.eyeContact); break;
        case 'posture': toggle('posture', state.posture === 'low' || state.posture === 'seated' ? 'standing' : 'low'); break;
        case 'armsCrossed': toggle('armsCrossed', !state.armsCrossed); break;
        case 'turnedAway': toggle('turnedAway', !state.turnedAway); break;
      }
    } else if (key === '8') {
      smiling = true;
    } else if (key === '9') {
      opts.nod();
    } else if (key === 'v') {
      opts.togglePreview();
    } else {
      return;
    }
    event.preventDefault();
  }

  function keyup(event: KeyboardEvent) {
    if (event.key === '8') smiling = false;
  }

  function blur() {
    smiling = false;
  }

  window.addEventListener('keydown', keydown);
  window.addEventListener('keyup', keyup);
  window.addEventListener('blur', blur);

  return {
    apply(state: NonverbalState, setting: Setting): NonverbalState {
      const keyboardOnly = state.source === 'keyboard';
      if (!keyboardOnly && !zone && !smiling && Object.keys(overrides).length === 0) return state;
      const base: NonverbalState = keyboardOnly ? {
        ...emptyState(state.t, 'keyboard'),
        mode: setting === 'desk' ? 'near' : 'far',
        eyeContact: true,
        faceVisible: true,
        zone: setting === 'bed' ? 'room' : 'unknown',
        posture: setting === 'desk' ? 'seated' : 'standing',
        head: { x: 0, y: 0, z: setting === 'desk' ? 0.2 : 0.55 },
      } : state;
      const depths = { door: 0.95, room: 0.55, bedside: 0.25, unknown: base.head.z };
      const next = {
        ...base,
        ...overrides,
        source: 'keyboard' as const,
        mode: zone ? 'far' as const : base.mode,
        zone: zone ?? base.zone,
        smile: smiling ? 1 : base.smile,
        frown: smiling ? 0 : base.frown,
        head: zone ? { ...base.head, z: depths[zone] } : base.head,
      };
      if (next.turnedAway) next.eyeContact = false;
      return next;
    },
    dispose() {
      window.removeEventListener('keydown', keydown);
      window.removeEventListener('keyup', keyup);
      window.removeEventListener('blur', blur);
    },
  };
}
