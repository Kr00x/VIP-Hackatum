/// <reference types="vite/client" />

import type { AppEvents, AppMode, CaseFile, CaseSummary, Health, Phase, Report, Setting, StudentAction } from '../../../shared/types';
import { encounterOf, relativeById, startOf } from '../../../shared/encounter';
import { bus } from '../bus';
import { button, element, renderReport, textList, type ReportContext } from './report';
import { startStationClock } from './timeLimit';
import { createLetterTool } from './letterTool';
import { createNotePanel } from './notePanel';
import { createHintSound, createMistakeBeep } from './hintSound';
import { createChecklistPanel } from './checklistPanel';
import type { NoteRequest, NoteResponse } from '../../../shared/note';
import './ui.css';
import { installFeel } from './feel';
import { createCredits } from './credits';
import { voiceControls } from './voiceControls';

export interface UIDeps {
  listCases(): Promise<CaseSummary[]>;
  loadCase(id: string): Promise<CaseFile>;
  loadHealth(): Promise<Health>; // asked again when the server had not answered while the page loaded
  onStart(o: { caseFile: CaseFile; mode: AppMode; setting: Setting; voice: boolean; visionSource: 'camera' | 'keyboard' }): void;
  onEnd(reason: 'student' | 'time_limit'): void;
  onRecoverVoice(voice: boolean): void;
  onStudentText(text: string): void;
  getNote(r: NoteRequest): Promise<NoteResponse>; // live clinical note (training panel)
  generateCase(letter: string): Promise<{ id: string }>; // letter -> new case (start screen)
}

export interface UIController {
  showStart(health: Health): void;
  showEncounter(c: CaseFile, mode: AppMode, setting: Setting, limitSeconds: number): void;
  showLoading(text: string): void;
  showReport(r: Report, context: ReportContext): void;
}

const settingLabels: Record<Setting, string> = { desk: 'Consultation desk', bed: 'Hospital bedside' };
const caseOrder = ['stroke-truck-driver', 'stroke-son-hallway', 'tia-teacher-anxious', 'hannah-collins', 'claire-donnelly', 'gregory-hale'];
const pairLabels: Record<string, string> = {
  'stroke-truck-driver': 'Frank Miller · Scenario 1 of 2',
  'stroke-son-hallway': 'Frank Miller · Scenario 2 of 2',
  'hannah-collins': 'Same diagnosis · different person',
  'claire-donnelly': 'Same diagnosis · different person',
};

function caseSourceBadge(source: CaseFile['source']): string {
  if (source?.kind === 'authored') return 'Written by the team';
  if (source?.kind === 'generated') return 'Generated from examiner input';
  if (source?.kind === 'synthetic_letter') return 'Synthetic letter (GraSCCo)';
  if (source?.kind !== 'published_case_report') return '';

  const pmid = /^(?:PMID\s+)?(\d+)$/i.exec(source.id?.trim() ?? '')?.[1];
  return `Published case report${pmid ? ` · PMID\u00a0${pmid}` : ''}`;
}

function choices<T extends string>(label: string, name: string, options: [T, string][], initial: T) {
  const group = element('fieldset', 'vip-choices');
  group.append(element('legend', '', label));
  const inputs = new Map<T, HTMLInputElement>();
  for (const [value, title] of options) {
    const option = element('label', 'vip-option');
    const input = element('input');
    input.type = 'radio';
    input.name = name;
    input.value = value;
    input.checked = value === initial;
    inputs.set(value, input);
    option.append(input, element('span', '', title));
    group.append(option);
  }
  return {
    group,
    value() { return [...inputs].find(([, input]) => input.checked)?.[0] ?? initial; },
  };
}

function shortcutAllowed(event: KeyboardEvent): boolean {
  if (event.defaultPrevented || event.repeat || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return false;
  return !(event.target instanceof Element &&
    event.target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])'));
}

function recordPanel(c: CaseFile, signal: AbortSignal, knownPeople?: ReadonlySet<string>) {
  const panel = element('section', 'vip-panel vip-record');
  panel.hidden = true;
  panel.id = 'vip-patient-record';
  const toggle = button('Patient record (R)', () => setOpen(Boolean(panel.hidden)));
  toggle.setAttribute('aria-controls', panel.id);
  toggle.setAttribute('aria-expanded', 'false');
  toggle.setAttribute('aria-keyshortcuts', 'R');

  function setOpen(open: boolean) {
    if (open === !panel.hidden) return;
    panel.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    bus.emit('record:toggle', { open });
  }

  panel.append(element('h2', '', 'Patient record'), element('p', '', c.record.summary));
  const contacts = element('div');
  function refreshContacts() {
    const introduced = c.record.relatives.filter(relative => knownPeople?.has(relative.id));
    const rows = introduced.map(relative =>
      `${relative.name} (${relative.relation}, ${relative.relationship}) — ${relative.authorized ? 'Authorized to receive information' : 'Not authorized to receive information'}${relative.notes ? `. ${relative.notes}` : ''}`,
    );
    contacts.replaceChildren(textList(rows, 'No contacts identified.'));
  }
  refreshContacts();
  for (const [title, items] of [
    ['History', c.record.history], ['Medications', c.record.medications], ['Allergies', c.record.allergies],
  ] as const) {
    panel.append(element('h3', '', title), textList(items, 'None listed.'));
  }
  panel.append(element('h3', '', 'Contacts'), contacts, element('h3', '', 'Notes'), textList(c.record.notes, 'None listed.'));

  document.addEventListener('keydown', event => {
    if (!shortcutAllowed(event) || event.key.toLowerCase() !== 'r') return;
    if (toggle.closest('[hidden], [inert]') || document.querySelector('dialog[open]')) return;
    event.preventDefault();
    setOpen(Boolean(panel.hidden));
  }, { signal });
  signal.addEventListener('abort', () => setOpen(false), { once: true });
  return { panel, toggle, close: () => setOpen(false), refreshContacts };
}

export function mountUI(root: HTMLElement, deps: UIDeps): UIController {
  installFeel(root);
  let view = new AbortController();
  let lastHealth: Health = { openai: false, realtimeModel: '', textModel: '' };
  let hintAudio: AudioContext | undefined;
  let status: HTMLElement;

  function show(content: HTMLElement): AbortSignal {
    view.abort();
    view = new AbortController();
    status = element('p', 'vip-error');
    status.setAttribute('role', 'status');
    root.replaceChildren(content, status);
    const heading = content.querySelector('h1');
    if (heading) {
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
    }
    const unsubscribe = bus.on('error', ({ message }) => { status.textContent = message; });
    view.signal.addEventListener('abort', unsubscribe, { once: true });
    return view.signal;
  }

  function run(action: () => void, fallback: string) {
    try {
      action();
      return true;
    } catch (error) {
      console.error(fallback, error);
      status.textContent = fallback;
      return false;
    }
  }

  function showStart(health: Health) {
    lastHealth = health;
    const page = element('main', 'vip-page');
    const content = element('div', 'vip-page-content vip-setup');
    const heading = element('h1', '', 'Virtual Interview Patient');
    const form = element('form', 'vip-setup-form');
    const fields = element('fieldset', 'vip-setup-fields');
    const caseGroup = element('fieldset', 'vip-case-group');
    const caseCards = element('div', 'vip-case-cards');
    const caseStatus = element('p', 'vip-muted', 'Loading cases…');
    caseStatus.setAttribute('role', 'status');
    caseGroup.append(element('legend', '', 'Choose a neurology case'), caseCards, caseStatus);
    const mode = choices<AppMode>('Mode', 'vip-mode', [['training', 'Training'], ['test', 'Test']], 'training');
    const next = element('button', 'vip-primary', 'Review scenario');
    next.type = 'submit';
    next.disabled = true;
    const about = createCredits();
    const actions = element('div', 'vip-actions');
    actions.append(next, about.open);
    fields.append(caseGroup, mode.group, actions);
    form.append(fields);
    const letter = createLetterTool({
      enabled: health.textModel !== 'mock',
      generate: text => deps.generateCase(text),
      onCreated: id => { void listCases(id); },
    });
    content.append(heading, form, letter);
    page.append(content, about.panel);
    const signal = show(page);
    let selected: CaseSummary | undefined;
    const files = new Map<string, Promise<CaseFile>>();
    function caseFileFor(id: string) {
      const cached = files.get(id);
      if (cached) return cached;
      const request = deps.loadCase(id);
      files.set(id, request);
      void request.catch(() => files.delete(id));
      return request;
    }

    async function listCases(preferredId?: string) {
      caseStatus.textContent = 'Loading cases…';
      retry.hidden = true;
      try {
        const cases = await deps.listCases();
        if (signal.aborted) return;
        caseCards.replaceChildren();
        const priority = (id: string) => caseOrder.includes(id) ? caseOrder.indexOf(id) : caseOrder.length;
        cases.sort((a, b) => priority(a.id) - priority(b.id) || a.title.localeCompare(b.title, 'en'));
        selected = cases.find(summary => summary.id === preferredId) ?? cases[0];
        if (!selected) {
          caseStatus.textContent = 'No cases available.';
          retry.hidden = false;
          return;
        }
        for (const summary of cases) {
          const option = element('div', 'vip-case-option');
          const card = element('label', 'vip-case-card');
          const badge = element('small', 'vip-muted vip-case-source');
          const input = element('input');
          input.type = 'radio';
          input.name = 'vip-case';
          input.value = summary.id;
          input.checked = summary === selected;
          input.addEventListener('change', () => { selected = summary; });
          const description = element('span');
          description.append(element('strong', '', summary.title),
            element('span', 'vip-muted', `${summary.patientName}, ${summary.age} · ${settingLabels[summary.setting]}`));
          if (pairLabels[summary.id]) description.append(element('small', 'vip-case-pair', pairLabels[summary.id]));
          option.dataset.case = summary.id;
          card.append(input, description);
          option.append(card, badge);
          caseCards.append(option);
          void caseFileFor(summary.id).then(file => badge.replaceChildren(caseSourceBadge(file.source)),
            () => { badge.textContent = 'Source unavailable'; });
        }
        caseStatus.textContent = '';
        next.disabled = false;
      } catch (error) {
        if (signal.aborted) return;
        console.error('Could not list cases', error);
        caseStatus.textContent = 'Could not load the case list.';
        retry.hidden = false;
      }
    }
    const retry = button('Retry', () => { void listCases(); });
    caseGroup.append(retry);
    void listCases();

    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (!selected || fields.disabled) return;
      fields.disabled = true;
      status.textContent = '';
      next.textContent = 'Loading scenario…';
      try {
        // The server had not answered when the page loaded (main.ts marks that with realtimeModel '-'). Ask again now:
        // with the stale answer the encounter would start in text mode without saying why.
        if (health.realtimeModel === '-') health = lastHealth = await deps.loadHealth().catch(() => health);
        if (signal.aborted) return;
        const options = { mode: mode.value(), voice: health.openai, visionSource: 'camera' as const };
        const caseFile = await caseFileFor(selected.id);
        if (signal.aborted) return;
        const scenario = element('section', 'vip-scenario');
        const title = element('h2', '', caseFile.title);
        const actions = element('div', 'vip-actions');
        const scenarioScope = new AbortController();
        const record = recordPanel(caseFile, AbortSignal.any([signal, scenarioScope.signal]));
        const back = button('Back to setup', () => {
          scenarioScope.abort();
          scenario.remove();
          form.hidden = false;
          letter.hidden = false;
          next.focus();
        });
        const begin = button('Begin encounter', () => {
          begin.disabled = true;
          record.close();
          if (options.mode === 'training' && typeof AudioContext !== 'undefined') {
            try {
              hintAudio ??= new AudioContext();
              void hintAudio.resume().catch(() => undefined);
            } catch {
              // Visual hints still work when Web Audio is unavailable.
            }
          }
          if (!run(() => deps.onStart({ caseFile, setting: caseFile.setting, ...options }), 'Could not start the encounter.')) begin.disabled = false;
        }, 'vip-primary');
        actions.append(begin, record.toggle, back);
        const encounter = encounterOf(caseFile);
        const objectives = element('ul', 'vip-list');
        for (const objective of caseFile.objectives ?? []) objectives.append(element('li', '', objective.text));
        // Anonymous until introduced: the student must ask who is there (names appear via identity:known).
        const present = caseFile.record.relatives.filter(relative => relative.present)
          .map(relative => relative.avatar?.body === 'F' ? 'a woman' : relative.avatar?.body === 'M' ? 'a man' : 'a visitor');
        const source = caseFile.source;
        // Provenance only where it says something: a published case report (PMID) or a generated case.
        // Team-authored cases carry no statement on screen (their case files keep the note).
        const provenance = element('p', 'vip-muted vip-provenance');
        if (source?.kind === 'published_case_report') {
          provenance.append(document.createTextNode('Medical story based on a published case report: '));
          // The paper title names the diagnosis, so it is left out before the encounter; PMID, dataset and licence stay.
          // No link either: the source page would reveal the diagnosis before the student has taken the history.
          const citation = [source.id ? `${/^\d+$/.test(source.id) ? 'PMID ' : ''}${source.id}` : '', source.dataset, source.license]
            .filter(Boolean).join(', ');
          provenance.append(document.createTextNode((citation || 'published case report') + '.'));
        } else if (source?.kind === 'generated') {
          provenance.textContent = `Generated from ${source.title ?? 'text provided by the examiner'}.`;
        }
        const showProvenance = source?.kind === 'published_case_report' || source?.kind === 'generated';
        if (showProvenance && source?.note) provenance.append(element('span', 'vip-muted', ` ${source.note}`));
        scenario.append(title, element('p', 'vip-muted', settingLabels[caseFile.setting]),
          element('p', '', caseFile.scenarioCard), ...(showProvenance ? [provenance] : []), element('h3', '', 'Your task'),
          element('p', '', caseFile.studentTask), element('p', 'vip-muted', encounter.context),
          // Objectives only in Training: in Test they would give away what is being graded.
          ...(options.mode === 'training' && objectives.childElementCount ? [element('h3', '', 'Objectives'), objectives] : []),
          element('p', 'vip-muted', `Present: ${present.length ? present.join(', ') : 'nobody else'}`), actions, record.panel);
        form.hidden = true;
        letter.hidden = true; // creating a patient belongs to setup, not to the scenario screen
        content.append(scenario);
        title.tabIndex = -1;
        title.focus();
      } catch (error) {
        if (signal.aborted) return;
        console.error('Could not load scenario', error);
        status.textContent = 'Could not load the scenario. Try again.';
      } finally {
        fields.disabled = false;
        next.textContent = 'Review scenario';
      }
    });
  }

  function showEncounter(c: CaseFile, mode: AppMode, setting: Setting, limitSeconds: number) {
    const trainingMode = mode === 'training';
    const hud = element('div', trainingMode ? 'vip-hud' : 'vip-hud vip-hud-test');
    const top = element('header', 'vip-hud-top');
    const left = element('div', 'vip-hud-left');
    const right = element('div', 'vip-hud-right');
    const bottom = element('div', 'vip-hud-bottom');
    const orientation = element('div', 'vip-panel vip-orientation');
    const situation = element('p');
    situation.setAttribute('role', 'status');
    const example = element('p', 'vip-muted vip-example');
    orientation.append(situation, example);
    const timer = element('strong', 'vip-panel vip-timer');
    left.append(timer);
    top.append(left);
    if (trainingMode) top.append(orientation);
    top.append(right);
    hud.append(top, bottom);
    const signal = show(hud);
    const mic = voiceControls(deps.onRecoverVoice);
    left.append(mic.controls, mic.recovery);
    left.append(status);
    const knownPeople = new Set<string>();
    const record = recordPanel(c, signal, knownPeople);
    const end = button('End encounter', () => finish('student'));
    function finish(reason: 'student' | 'time_limit') {
      if (end.disabled) return;
      end.disabled = true;
      record.close();
      if (!run(() => deps.onEnd(reason), 'Could not end the encounter.')) end.disabled = false;
    }
    end.dataset.variant = 'danger';
    const topActions = element('div', 'vip-actions');
    topActions.append(record.toggle, end);
    right.append(topActions, record.panel);

    const actionBar = element('div', 'vip-action-bar');
    const caption = element('p', 'vip-panel vip-caption');
    caption.hidden = true;
    const transcript = element('details', 'vip-panel vip-transcript');
    const turns = element('ol', 'vip-turns');
    const empty = element('p', 'vip-muted', 'Conversation will appear here.');
    transcript.append(element('summary', '', 'Transcript'), empty, turns);
    transcript.addEventListener('toggle', () => {
      if (transcript.open) turns.scrollTop = turns.scrollHeight;
    });
    const form = element('form', 'vip-panel vip-text-form');
    const input = element('input');
    input.type = 'text';
    input.placeholder = 'Type a message';
    input.setAttribute('aria-label', 'Message');
    const send = element('button', 'vip-primary', 'Send');
    send.type = 'submit';
    form.append(input, send);
    form.addEventListener('submit', event => {
      event.preventDefault();
      const text = input.value.trim();
      if (text && run(() => deps.onStudentText(text), 'Could not send the message.')) input.value = '';
    });
    bottom.append(actionBar, caption, form);
    left.insertBefore(transcript, status);

    const initial = startOf(c);
    const hallwayCase = initial.phase === 'hallway';
    let phase: Phase = initial.phase;
    let present = initial.relativesPresent;
    let waiting: string[] = [];
    let voice = lastHealth.openai;
    let disconnectDetail: string | undefined;
    let knocked = false;
    let disinfected = false;
    let keyboard = false;
    let seated = setting === 'desk';
    const patient = c.patient.name;
    const firstName = (name: string) => name.trim().split(/\s+/)[0];
    const patientFirstName = firstName(patient);
    type Control = { key: string; action: StudentAction; label?: string; primary?: boolean };
    let controls: Control[] = [];
    let orientationTimer = 0;
    let previousSituation = '';

    // Names appear only once the student has learned them (identity:known); until then roles only.
    const patientLabel = () => knownPeople.has('patient') ? patient : 'the patient';
    const personLabel = (person: { id: string; name: string; relation: string }) =>
      knownPeople.has(person.id) ? person.name + ' (' + person.relation + ')' : 'A visitor';
    const addressName = (person: { id: string; name: string }) => knownPeople.has(person.id) ? firstName(person.name) + ', ' : '';

    function drawSituation() {
      if (!trainingMode) return;
      const relative = relativeById(c, present[0]);
      const outside = relativeById(c, waiting[0]);
      let line = '';
      let sample = '';
      const prompt = voice ? 'Say' : 'Type';
      switch (phase) {
        case 'outside_door':
          if (hallwayCase) line = "You are outside the patient's room.";
          break;
        case 'hallway':
          line = relative ? (knownPeople.has(relative.id) ? relative.name + ' has' : 'Someone has') + ' stopped you in the corridor. Find out who they are.' : 'You are in the corridor.';
          break;
        case 'conversation':
          line = 'You are with ' + patientLabel() + '.';
          for (const id of present) {
            const person = relativeById(c, id);
            if (person) line += ' ' + personLabel(person) + ' is here too.';
          }
          for (const id of waiting) {
            const person = relativeById(c, id);
            if (person) line += ' ' + (knownPeople.has(person.id) ? person.name : 'A visitor') + ' is waiting outside.';
          }
          if (relative) sample = prompt + ': "' + addressName(relative) + 'could you give us a moment?"';
          else if (outside) sample = prompt + ': "' + addressName(outside) + 'please come back in."';
          break;
        case 'aside':
          line = relative ? 'Side room: you are alone with ' + (knownPeople.has(relative.id) ? relative.name : 'the visitor') + '.' : 'You are in the side room.';
          break;
        case 'closing':
          line = 'Wrapping up. End the encounter when you are done.';
          break;
        case 'ended':
          line = 'Encounter ended.';
          break;
      }
      if (situation.textContent !== line) situation.textContent = line;
      example.hidden = !sample;
      if (example.textContent !== sample) example.textContent = sample;
      const situationKey = JSON.stringify([phase, [...present].sort(), [...waiting].sort()]);
      if (situationKey === previousSituation) return;
      previousSituation = situationKey;
      window.clearTimeout(orientationTimer);
      orientation.classList.toggle('vip-orientation-visible', Boolean(line));
      orientationTimer = window.setTimeout(() => orientation.classList.remove('vip-orientation-visible'), 6000);
    }

    function drawActions() {
      controls = [];
      if (hallwayCase && phase === 'outside_door') {
        controls.push(
          { key: 'K', action: 'knock', label: 'Knock', primary: !knocked },
          { key: 'E', action: 'enter', label: 'Open door', primary: knocked },
        );
      } else if (phase === 'hallway') {
        controls.push(
          { key: 'P', action: 'move_somewhere_private', label: 'Go to a quiet room' },
          { key: 'E', action: 'enter', label: "Go to the patient's room" },
        );
      } else if (phase === 'aside') {
        controls.push({ key: 'B', action: 'return_to_room', label: 'Back to ' + (knownPeople.has('patient') ? patientFirstName : 'the patient') });
      } else if (phase === 'conversation' || phase === 'closing') {
        if (!disinfected) controls.push({ key: 'H', action: 'hand_hygiene', label: 'Disinfect hands' });
        const relative = relativeById(c, present[0] ?? waiting[0]);
        if (relative) controls.push({ key: 'A', action: 'take_relative_aside', label: 'Speak with ' + (knownPeople.has(relative.id) ? firstName(relative.name) : 'the visitor') + ' in private' });
        if (present.length) controls.push({ key: 'O', action: 'ask_relative_out' });
        if (waiting.length) controls.push({ key: 'I', action: 'invite_relative_back' });
        if (keyboard) controls.push({ key: 'S', action: seated ? 'stand_up' : 'sit_down', label: seated ? 'Stand up' : 'Sit down' });
      }

      const focusedKey = actionBar.contains(document.activeElement)
        ? (document.activeElement as HTMLElement).dataset.key : undefined;
      const showButtons = trainingMode || phase === 'hallway' || phase === 'outside_door' || phase === 'aside';
      const buttons = controls.flatMap(control => {
        if (!control.label || !showButtons) return [];
        const node = button(control.label + ' [' + control.key + ']', () => emitAction(control.action), control.primary ? 'vip-primary' : '');
        node.dataset.key = control.key;
        node.setAttribute('aria-keyshortcuts', control.key);
        return [node];
      });
      actionBar.replaceChildren(...buttons);
      actionBar.hidden = buttons.length === 0;
      if (focusedKey) {
        const next = buttons.find(node => node.dataset.key === focusedKey);
        (next ?? buttons[0] ?? input).focus({ preventScroll: true });
      }
    }

    function emitAction(action: StudentAction) {
      if (action === 'knock') knocked = true;
      if (action === 'hand_hygiene') disinfected = true;
      if (action === 'sit_down') seated = true;
      if (action === 'stand_up') seated = false;
      bus.emit('student:action', { action });
      drawActions();
    }

    drawSituation();
    drawActions();
    const subscriptions = [
      bus.on('session:start', session => {
        startStationClock(timer, mode, limitSeconds, signal, finish);
        voice = session.voice;
        drawSituation();
      }),
      bus.on('voice:status', next => {
        mic.update(next);
        disconnectDetail = next.state === 'closed' ? next.detail : undefined;
        voice = next.state === 'live';
        input.disabled = send.disabled = !['live', 'text', 'muted'].includes(next.state);
        drawSituation();
      }),
      bus.on('error', ({ message }) => {
        // The recovery panel already displays this transport failure.
        if (disconnectDetail && message.endsWith(disconnectDetail)) status.textContent = '';
      }),
      bus.on('encounter:phase', ({ phase: next, relativesPresent, waitingOutside }) => {
        if (next === 'outside_door' && phase !== next) knocked = false;
        phase = next;
        present = relativesPresent;
        waiting = waitingOutside ?? [];
        drawSituation();
        drawActions();
      }),
      bus.on('nonverbal:state', ({ source, posture }) => {
        const next = source === 'keyboard';
        if (keyboard === next) return;
        keyboard = next;
        if (keyboard && posture !== 'unknown') seated = posture === 'seated' || posture === 'low';
        drawActions();
      }),
    ];
    document.addEventListener('keydown', event => {
      if (document.querySelector('dialog[open]')) {
        event.stopPropagation();
        return;
      }
      if (!shortcutAllowed(event)) return;
      if (event.key.toLowerCase() === 'm' && !mic.mute.disabled) {
        event.preventDefault();
        mic.mute.click();
        return;
      }
      const control = controls.find(item => item.key.toLowerCase() === event.key.toLowerCase());
      if (!control) return;
      event.preventDefault();
      emitAction(control.action);
    }, { signal });

    let captionTimer = 0;
    const relativeColors = ['#ffd18f', '#b9c6ff', '#ffaed3', '#d2ea9d'];
    subscriptions.push(bus.on('identity:known', ({ id }) => {
      knownPeople.add(id);
      record.refreshContacts();
      drawSituation();
      drawActions();
    }));
    type CaptionLine = Pick<AppEvents['transcript'], 'speaker' | 'who' | 'text'>;
    let liveCaptionId: string | undefined;
    function speakerName(turn: CaptionLine) {
      const relative = turn.who ? relativeById(c, turn.who) : undefined;
      return turn.speaker === 'student' ? 'You'
        : turn.speaker === 'relative' ? relative && knownPeople.has(relative.id) ? firstName(relative.name) : 'Visitor'
        : knownPeople.has('patient') ? patientFirstName : 'Patient';
    }
    function showCaption(turn: CaptionLine, responseId?: string) {
      liveCaptionId = responseId;
      const name = element('strong', '', speakerName(turn) + ': ');
      const relative = turn.who ? relativeById(c, turn.who) : undefined;
      const index = relative ? c.record.relatives.indexOf(relative) : 0;
      name.style.color = turn.speaker === 'relative'
        ? relativeColors[index % relativeColors.length] : 'var(--vip-accent)';
      caption.replaceChildren(name, turn.text);
      caption.hidden = false;
      caption.scrollTop = 0;
      window.clearTimeout(captionTimer);
      if (!responseId) captionTimer = window.setTimeout(() => { caption.hidden = true; }, 8000);
    }
    subscriptions.push(bus.on('voice:caption', turn => {
      if (turn.text && !/\[(?:Event|Director)\]/i.test(turn.text)) {
        showCaption(turn, turn.responseId);
      } else if (liveCaptionId === turn.responseId) {
        liveCaptionId = undefined;
        caption.hidden = true;
      }
    }));
    subscriptions.push(bus.on('transcript', turn => {
      if (turn.speaker === 'system' || /\[(?:Event|Director)\]/i.test(turn.text)) return;
      const row = element('li');
      row.append(element('strong', '', speakerName(turn)), element('p', '', turn.text));
      empty.hidden = true;
      turns.append(row);
      turns.scrollTop = turns.scrollHeight;
      if (turn.speaker !== 'student') showCaption(turn);
    }));

    let hintTimer = 0;
    if (trainingMode) {
      const notifyHint = createHintSound(hintAudio, signal);
      const training = element('section', 'vip-panel vip-training');
      const trustHeader = element('div', 'vip-trust-header');
      const value = element('strong', '', String(Math.round(c.trust.start)) + ' / 100');
      const meter = element('meter');
      meter.min = 0;
      meter.max = 100;
      meter.value = c.trust.start;
      meter.setAttribute('aria-label', 'Patient trust');
      trustHeader.append(element('span', '', 'Patient trust'), value);
      training.append(trustHeader, meter);
      const hint = element('p', 'vip-panel vip-hint');
      hint.hidden = true;
      hint.setAttribute('role', 'status');
      left.insertBefore(training, status);
      // Mistakes: red box with what went wrong and a tip, plus a short beep.
      const beep = createMistakeBeep(hintAudio, signal);
      const mistake = element('div', 'vip-panel vip-mistake');
      mistake.hidden = true;
      mistake.setAttribute('role', 'alert');
      let mistakeTimer = 0;
      let lastMistakeAt = -Infinity;
      left.insertBefore(mistake, status);
      left.insertBefore(hint, status);
      // Live to-do list toward 100%; at 100% a banner offers to finish the interview.
      const todo = createChecklistPanel();
      left.insertBefore(todo.element, status);
      const complete = element('div', 'vip-panel vip-complete');
      complete.hidden = true;
      complete.setAttribute('role', 'status');
      complete.append(element('strong', '', '100% – everything on the list is done.'),
        button('Finish interview', () => end.click(), 'vip-primary'));
      timer.after(complete);
      subscriptions.push(
        bus.on('mistake', ({ text, tip }) => {
          window.clearTimeout(mistakeTimer);
          // Mistakes found together (e.g. no greeting, no introduction, closed first question) share one box, max 3.
          const entry = element('div', 'vip-mistake-entry');
          entry.append(element('strong', '', text), ...(tip ? [element('span', '', tip)] : []));
          const recent = !mistake.hidden && performance.now() - lastMistakeAt < 1500;
          lastMistakeAt = performance.now();
          if (recent) mistake.append(entry); else mistake.replaceChildren(entry);
          while (mistake.childElementCount > 3) mistake.firstElementChild?.remove();
          mistake.hidden = false;
          mistake.classList.remove('vip-hint-pulse');
          void mistake.offsetWidth;
          mistake.classList.add('vip-hint-pulse');
          beep();
          mistakeTimer = window.setTimeout(() => { mistake.hidden = true; }, 6000);
        }),
        bus.on('checklist:update', (checklist) => {
          todo.update(checklist);
          if (checklist.complete && complete.hidden) complete.hidden = false;
        }),
        () => window.clearTimeout(mistakeTimer),
      );
      // Live clinical note: training only, collapsed until the student opens it.
      const note = createNotePanel({ caseFile: c, getNote: deps.getNote });
      left.insertBefore(note.element, status);
      subscriptions.push(() => note.dispose());
      subscriptions.push(
        bus.on('trust:change', change => {
          meter.value = change.value;
          value.textContent = String(Math.round(change.value)) + ' / 100';
        }),
        bus.on('hint', message => {
          window.clearTimeout(hintTimer);
          hint.textContent = message.text;
          hint.dataset.kind = message.kind;
          hint.hidden = false;
          hint.classList.remove('vip-hint-pulse');
          void hint.offsetWidth;
          hint.classList.add('vip-hint-pulse');
          notifyHint();
          hintTimer = window.setTimeout(() => { hint.hidden = true; }, 8000);
        }),
      );
    }

    let quizTimer = 0;
    let quiz: HTMLDialogElement | undefined;
    if (trainingMode) subscriptions.push(bus.on('quiz:open', ({ question, options }) => {
      const badNews = c.badNews;
      if (!badNews || quiz) return;
      const dialog = element('dialog', 'vip-quiz');
      quiz = dialog;
      dialog.setAttribute('aria-labelledby', 'vip-quiz-title');
      dialog.addEventListener('cancel', event => event.preventDefault());
      const title = element('h2', '', question);
      title.id = 'vip-quiz-title';
      title.tabIndex = -1;
      const answers = element('div', 'vip-quiz-options');
      const feedback = element('div', 'vip-quiz-feedback');
      feedback.hidden = true;
      feedback.setAttribute('role', 'status');
      for (const [answerIndex, option] of options.entries()) {
        answers.append(button(option, () => {
          if (answers.hidden) return;
          answers.hidden = true;
          const correct = answerIndex === badNews.correctIndex;
          bus.emit('quiz:answer', { answerIndex, correct });
          if (signal.aborted) return;
          feedback.append(element('strong', '', correct ? 'Correct' : 'Incorrect'), element('p', '', badNews.explanation));
          feedback.hidden = false;
          title.focus();
          quizTimer = window.setTimeout(() => {
            dialog.close();
            dialog.remove();
            hud.inert = false;
            input.focus({ preventScroll: true });
          }, 3000);
        }));
      }
      dialog.append(title, answers, feedback);
      root.append(dialog);
      hud.inert = true;
      dialog.showModal();
      title.focus();
    }));

    signal.addEventListener('abort', () => {
      subscriptions.forEach(unsubscribe => unsubscribe());
      window.clearTimeout(hintTimer);
      window.clearTimeout(orientationTimer);
      window.clearTimeout(captionTimer);
      window.clearTimeout(quizTimer);
      quiz?.close();
    }, { once: true });
  }

  return {
    showStart,
    showEncounter,
    showLoading(text) {
      const screen = element('div', 'vip-page vip-loading');
      const message = element('p', '', text);
      message.setAttribute('role', 'status');
      screen.append(message);
      show(screen);
    },
    showReport(report, context) { show(renderReport(report, () => showStart(lastHealth), context)); },
  };
}
