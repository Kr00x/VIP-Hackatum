// Start screen: turn a pasted doctor's letter, a short problem or a filled-in case form into a new patient case.
import { CASE_FORM_TEMPLATE } from '../../../shared/caseForm';
import { element } from './report';

const MAX_CHARS = 8000;

export function createLetterTool(o: { enabled: boolean; generate: (letter: string) => Promise<{ id: string }>; onCreated: (id: string) => void }) {
  const tool = element('details', 'vip-panel vip-letter');
  tool.append(element('summary', '', 'Create a patient from a letter or a short problem'));
  const body = element('div', 'vip-letter-body');
  const text = element('textarea', 'vip-letter-text');
  text.rows = 8;
  text.maxLength = MAX_CHARS;
  text.placeholder = 'Paste a discharge or referral letter (English or German), type a short problem, e.g. "58-year-old woman, sudden severe headache, smoker", or press "Use template" for a case form.';
  text.setAttribute('aria-label', 'Doctor\'s letter, short problem or case form');
  const go = element('button', 'vip-primary', 'Generate patient');
  go.type = 'button';
  go.disabled = true;
  // Case form: the details a good case needs; empty fields are completed by the model.
  const useTemplate = element('button', '', 'Use template');
  useTemplate.type = 'button';
  useTemplate.disabled = !o.enabled;
  useTemplate.title = 'Add a form with the details a case needs. Fields you leave empty are filled in for you.';
  useTemplate.addEventListener('click', () => {
    const existing = text.value.trimEnd(); // never replace what the examiner already wrote
    const start = existing ? existing.length + 2 : 0;
    text.value = existing ? `${existing}\n\n${CASE_FORM_TEMPLATE}` : CASE_FORM_TEMPLATE;
    go.disabled = !o.enabled || !text.value.trim();
    text.rows = Math.min(30, text.value.split('\n').length + 1); // show the whole form, not just its end
    text.scrollTop = 0;
    text.focus();
    const hint = text.value.indexOf('[', start); // select the first [hint] so typing replaces it
    if (hint >= 0) text.setSelectionRange(hint, text.value.indexOf(']', hint) + 1);
  });
  const status = element('p', 'vip-muted');
  status.setAttribute('role', 'status');
  if (!o.enabled) {
    text.disabled = true;
    status.textContent = 'Needs a text model (OpenAI key or TEXT_BASE_URL in .env).';
  }
  text.addEventListener('input', () => { go.disabled = !o.enabled || !text.value.trim(); });
  go.addEventListener('click', async () => {
    go.disabled = true;
    useTemplate.disabled = true;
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
      useTemplate.disabled = !o.enabled;
      go.disabled = !o.enabled || !text.value.trim();
    }
  });
  const actions = element('div', 'vip-letter-actions');
  actions.append(go, useTemplate);
  body.append(text, actions, status);
  tool.append(body);
  return tool;
}
