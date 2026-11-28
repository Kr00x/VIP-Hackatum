// Live clinical note (training mode): a collapsible panel that fills in while the student talks.
// Refreshes in the background after each patient or relative line; never blocks the conversation.
import { NOTE_LABELS, NOTE_SECTIONS, noteItemCount, type ClinicalNote, type NoteRequest, type NoteResponse } from '../../../shared/note';
import type { CaseFile, TranscriptTurn } from '../../../shared/types';
import { bus } from '../bus';
import { element } from './report';

const DEBOUNCE_MS = 1200;

export function createNotePanel(o: { caseFile: CaseFile; getNote: (r: NoteRequest) => Promise<NoteResponse> }) {
  const panel = element('details', 'vip-panel vip-note');
  const summary = element('summary');
  const count = element('span', 'vip-note-count', '0');
  summary.append(element('span', '', 'Clinical note'), count);
  const body = element('div', 'vip-note-body');
  body.append(element('p', 'vip-muted', 'Fills in as the patient tells you things.'));
  panel.append(summary, body);

  const transcript: TranscriptTurn[] = [];
  const revealed = new Set<string>();
  let shown = new Set<string>();
  let timer = 0;
  let inFlight = false;
  let dirty = false;
  let disposed = false;

  function render(note: ClinicalNote) {
    const total = noteItemCount(note);
    count.textContent = String(total);
    if (!total) return;
    const next = new Set<string>();
    body.replaceChildren(...NOTE_SECTIONS.filter(section => note[section].length).map(section => {
      const block = element('section', 'vip-note-section');
      const list = element('ul');
      for (const line of note[section]) {
        const key = section + '|' + line;
        next.add(key);
        list.append(element('li', shown.has(key) ? '' : 'vip-note-new', line));
      }
      block.append(element('h4', '', NOTE_LABELS[section]), list);
      return block;
    }));
    shown = next;
  }

  async function refresh() {
    if (disposed) return;
    if (inFlight) { dirty = true; return; }
    inFlight = true;
    dirty = false;
    try {
      const { note } = await o.getNote({ caseId: o.caseFile.id, transcript: transcript.slice(-60), revealedFactIds: [...revealed] });
      if (!disposed) render(note);
    } catch (error) {
      console.warn('[note] refresh failed', error); // keep the last note; the next line retries
    } finally {
      inFlight = false;
      if (dirty && !disposed) schedule();
    }
  }

  function schedule() {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => { void refresh(); }, DEBOUNCE_MS);
  }

  const unsubscribe = [
    bus.on('transcript', turn => {
      transcript.push(turn);
      if (turn.speaker === 'patient' || turn.speaker === 'relative') schedule();
    }),
    bus.on('patient:tool', call => {
      if (call.name === 'reveal_fact') revealed.add(call.args.factId);
    }),
  ];

  return {
    element: panel,
    dispose() {
      disposed = true;
      window.clearTimeout(timer);
      unsubscribe.forEach(off => off());
    },
  };
}
