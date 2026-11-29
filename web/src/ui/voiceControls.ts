import type { AppEvents } from '../../../shared/types';
import { bus } from '../bus';
import { button, element } from './report';

type VoiceState = AppEvents['voice:status']['state'];
const labels: Record<VoiceState, string> = {
  connecting: 'Connecting', live: 'Voice live', muted: 'Muted · the patient cannot hear you',
  reconnecting: 'Reconnecting', text: 'Text mode', closed: 'Disconnected',
};

export function voiceControls(recover: (voice: boolean) => void) {
  let state: VoiceState = 'connecting';
  const controls = element('div', 'vip-voice-controls');
  const badge = element('span', 'vip-chip');
  badge.setAttribute('role', 'status');
  const mute = button('Mute mic [M]', () => {
    if (state === 'live' || state === 'muted') bus.emit('voice:mute', { muted: state === 'live' });
  });
  mute.setAttribute('aria-keyshortcuts', 'M');
  mute.title = 'A question you have already asked will still be answered when you mute the microphone.';
  controls.append(badge, mute);
  const recovery = element('section', 'vip-panel vip-voice-recovery');
  const message = element('p');
  message.setAttribute('role', 'status');
  const actions = element('div', 'vip-actions');
  actions.append(button('Reconnect voice', () => recover(true)), button('Continue in text', () => recover(false)));
  recovery.append(message, actions);

  function update(status: AppEvents['voice:status']) {
    state = status.state;
    badge.textContent = labels[state];
    badge.dataset.tone = state === 'live' ? 'good' : state === 'closed' || state === 'muted' ? 'warn' : 'neutral';
    mute.disabled = state !== 'muted' && state !== 'live';
    mute.setAttribute('aria-pressed', String(state === 'muted'));
    mute.textContent = state === 'muted' ? 'Unmute mic [M]' : 'Mute mic [M]';
    recovery.hidden = state !== 'closed';
    if (!recovery.hidden) message.textContent = [status.detail, 'Your conversation is saved in this encounter.'].filter(Boolean).join(' ');
  }
  update({ state });
  return { controls, recovery, mute, update };
}
