// Start screen: turn a pasted doctor's letter into a new patient case.
import { element } from './report';

const MAX_CHARS = 8000;

export function createLetterTool(o: { enabled: boolean; generate: (letter: string) => Promise<{ id: string }>; onCreated: (id: string) => void }) {
  const tool = element('details', 'vip-panel vip-letter');
  tool.append(element('summary', '', 'Create a patient from a letter or a short problem'));
  const body = element('div', 'vip-letter-body');
  const text = element('textarea', 'vip-letter-text');
  text.rows = 8;
  text.maxLength = MAX_CHARS;
  text.placeholder = 'Paste a discharge or referral letter (English or German), or type a short problem, e.g. "58-year-old woman, sudden severe headache, smoker".';
  text.setAttribute('aria-label', 'Doctor\'s letter');
  const go = element('button', 'vip-primary', 'Generate patient');
  go.type = 'button';
  go.disabled = true;
  const status = element('p', 'vip-muted');
  status.setAttribute('role', 'status');
  if (!o.enabled) {
    text.disabled = true;
    status.textContent = 'Needs a text model (OpenAI key or TEXT_BASE_URL in .env).';
  }
  text.addEventListener('input', () => { go.disabled = !o.enabled || !text.value.trim(); });
  go.addEventListener('click', async () => {
    go.disabled = true;
    text.disabled = true;
    // Honest wait: the model writes a whole case (and may need a repair pass), which can take up to a minute.
    const started = Date.now();
    const tick = () => {
      status.textContent = `Writing the patient… this can take up to a minute (${Math.round((Date.now() - started) / 1000)} s).`;
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    try {
      const { id } = await o.generate(text.value);
      status.textContent = 'New patient added and selected.';
      text.value = '';
      go.textContent = 'Generate patient';
      o.onCreated(id);
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'Could not create the patient.';
      status.textContent = `${reason} Your text is kept. Try again.`;
      go.textContent = 'Try again';
    } finally {
      window.clearInterval(timer);
      text.disabled = !o.enabled;
      go.disabled = !o.enabled || !text.value.trim();
    }
  });
  body.append(text, go, status);
  tool.append(body);
  return tool;
}
