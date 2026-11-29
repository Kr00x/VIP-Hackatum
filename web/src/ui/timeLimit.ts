import { encounterOf } from '../../../shared/encounter';
import type { AppMode, CaseFile } from '../../../shared/types';
import { button, element } from './report';

export function stationSeconds(c: CaseFile, search: string): number {
  const override = Number(new URLSearchParams(search).get('limit'));
  if (Number.isSafeInteger(override) && override > 0) return override;
  const configured = Math.round((encounterOf(c).timeLimitMin ?? 10) * 60);
  return Number.isSafeInteger(configured) && configured > 0 ? configured : 600;
}

export function clock(seconds: number, padMinutes = true): string {
  return String(Math.floor(seconds / 60)).padStart(padMinutes ? 2 : 1, '0') + ':' + String(seconds % 60).padStart(2, '0');
}

export function startStationClock(timer: HTMLElement, mode: AppMode, limit: number, signal: AbortSignal,
  finish: (reason: 'student' | 'time_limit') => void): void {
  const startedAt = performance.now();
  const notice = element('div', 'vip-panel vip-hint vip-time-limit');
  const countdown = element('strong');
  notice.hidden = true;
  notice.setAttribute('role', 'status');
  notice.append(element('p', '', mode === 'training'
    ? 'Time is up. A real station would end here. Finish to see your feedback, or keep practising.'
    : 'Time is up. Finishing…'));
  notice.append(mode === 'training' ? button('Finish interview', () => finish('student'), 'vip-primary') : countdown);
  timer.after(notice);

  let tick = 0;
  function update() {
    const ms = performance.now() - startedAt;
    const elapsed = Math.floor(ms / 1000);
    const overtime = elapsed - limit;
    timer.textContent = overtime >= 0 ? clock(limit) + ' +' + clock(overtime, false) : clock(elapsed) + ' / ' + clock(limit);
    timer.classList.toggle('vip-timer-warn', overtime < 0 && overtime >= -120);
    timer.classList.toggle('vip-timer-over', overtime >= 0);
    if (overtime >= 0) {
      notice.hidden = false;
      if (mode === 'test') {
        if (overtime >= 10) {
          finish('time_limit');
          return;
        }
        countdown.textContent = (10 - overtime) + ' s';
      }
    }
    tick = window.setTimeout(update, (elapsed + 1) * 1000 - ms);
  }
  update();
  signal.addEventListener('abort', () => window.clearTimeout(tick), { once: true });
}
