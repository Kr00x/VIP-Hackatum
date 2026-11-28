// Start screen: turn a pasted doctor's letter into a new patient case.
import { element } from './report';

const MAX_CHARS = 8000;

export function createLetterTool(o: { enabled: boolean; generate: (letter: string) => Promise<{ id: string }>; onCreated: (id: string) => void }) {
  const tool = element('details', 'vip-panel vip-letter');
  tool.append(element('summary', '', 'Create a patient from a doctor\'s letter'));
  const body = element('div', 'vip-letter-body');
  const text = element('textarea', 'vip-letter-text');
  text.rows = 8;
  text.maxLength = MAX_CHARS;
  text.placeholder = 'Paste a discharge or referral letter. The facts, personality and hidden details of the new patient come from it.';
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
    status.textContent = 'Writing the case… (about 20–40 s)';
    try {
      const { id } = await o.generate(text.value);
      status.textContent = 'New patient added and selected.';
      text.value = '';
      o.onCreated(id);
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : 'Could not create the patient.';
    } finally {
      text.disabled = !o.enabled;
      go.disabled = !o.enabled || !text.value.trim();
    }
  });
  body.append(text, go, status);
  tool.append(body);
  return tool;
}
