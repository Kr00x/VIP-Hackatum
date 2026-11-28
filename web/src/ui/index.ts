/// <reference types="vite/client" />

import type { AppMode, CaseFile, CaseSummary, Health, Report, Setting } from '../../../shared/types';
import { encounterOf } from '../../../shared/encounter';
import { bus } from '../bus';
import { button, element, renderReport, textList } from './report';
import './ui.css';

export interface UIDeps {
  listCases(): Promise<CaseSummary[]>;
  loadCase(id: string): Promise<CaseFile>;
  onStart(o: { caseFile: CaseFile; mode: AppMode; setting: Setting; voice: boolean; visionSource: 'camera' | 'keyboard' }): void;
  onEnd(): void;
  onStudentText(text: string): void;
}

export interface UIController {
  showStart(health: Health): void;
  showEncounter(c: CaseFile, mode: AppMode, setting: Setting): void;
  showLoading(text: string): void;
  showReport(r: Report): void;
}

const settingLabels: Record<Setting, string> = { desk: 'Consultation desk', bed: 'Hospital bedside' };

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
    select(value: T) { inputs.get(value)!.checked = true; },
    value() { return [...inputs].find(([, input]) => input.checked)?.[0] ?? initial; },
  };
}

function recordPanel(c: CaseFile, signal: AbortSignal) {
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
  const relatives = c.record.relatives.map(relative =>
    `${relative.name} (${relative.relation}, ${relative.relationship}) — ${relative.authorized ? 'Authorized to receive information' : 'Not authorized to receive information'}${relative.notes ? `. ${relative.notes}` : ''}`,
  );
  for (const [title, items] of [
    ['History', c.record.history], ['Medications', c.record.medications], ['Allergies', c.record.allergies],
    ['Relatives', relatives], ['Notes', c.record.notes],
  ] as const) {
    panel.append(element('h3', '', title), textList(items, 'None listed.'));
  }

  document.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.repeat || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.key.toLowerCase() !== 'r') return;
    if (event.target instanceof HTMLElement && (event.target.isContentEditable || event.target.closest('input, textarea, select'))) return;
    if (toggle.closest('[hidden], [inert]')) return;
    event.preventDefault();
    setOpen(Boolean(panel.hidden));
  }, { signal });
  signal.addEventListener('abort', () => setOpen(false), { once: true });
  return { panel, toggle, close: () => setOpen(false) };
}

export function mountUI(root: HTMLElement, deps: UIDeps): UIController {
  let view = new AbortController();
  let lastHealth: Health = { openai: false, realtimeModel: '', textModel: '' };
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
    const settings = element('div', 'vip-settings');
    const mode = choices<AppMode>('Mode', 'vip-mode', [['training', 'Training'], ['test', 'Test']], 'training');
    const setting = choices<Setting>('Setting', 'vip-setting', [['desk', 'Desk'], ['bed', 'Bedside']], 'desk');
    const voice = choices('Conversation', 'vip-voice', [['voice', 'Voice'], ['text', 'Text']], health.openai ? 'voice' : 'text');
    const tracking = choices('Body language', 'vip-tracking', [['camera', 'Camera'], ['keyboard', 'Keyboard']], 'camera');
    if (!health.openai) {
      voice.group.querySelector<HTMLInputElement>('input[value="voice"]')!.disabled = true;
      voice.group.append(element('small', 'vip-muted', 'Voice is unavailable. Text is ready.'));
    }
    settings.append(mode.group, setting.group, voice.group, tracking.group);
    const next = element('button', 'vip-primary', 'Review scenario');
    next.type = 'submit';
    next.disabled = true;
    fields.append(caseGroup, settings, next);
    form.append(fields);
    content.append(heading, form);
    page.append(content);
    const signal = show(page);
    let selected: CaseSummary | undefined;

    async function listCases() {
      caseStatus.textContent = 'Loading cases…';
      retry.hidden = true;
      try {
        const cases = await deps.listCases();
        if (signal.aborted) return;
        caseCards.replaceChildren();
        selected = cases[0];
        if (!selected) {
          caseStatus.textContent = 'No cases available.';
          retry.hidden = false;
          return;
        }
        setting.select(selected.setting);
        for (const summary of cases) {
          const card = element('label', 'vip-case-card');
          const input = element('input');
          input.type = 'radio';
          input.name = 'vip-case';
          input.value = summary.id;
          input.checked = summary === selected;
          input.addEventListener('change', () => {
            selected = summary;
            setting.select(summary.setting);
          });
          const description = element('span');
          description.append(element('strong', '', summary.title),
            element('span', 'vip-muted', `${summary.patientName}, ${summary.age} · ${settingLabels[summary.setting]}`));
          card.append(input, description);
          caseCards.append(card);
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
      const options = { mode: mode.value(), setting: setting.value(), voice: voice.value() === 'voice', visionSource: tracking.value() };
      fields.disabled = true;
      status.textContent = '';
      next.textContent = 'Loading scenario…';
      try {
        const caseFile = await deps.loadCase(selected.id);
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
          next.focus();
        });
        const begin = button('Begin encounter', () => {
          begin.disabled = true;
          record.close();
          if (!run(() => deps.onStart({ caseFile, ...options }), 'Could not start the encounter.')) begin.disabled = false;
        }, 'vip-primary');
        actions.append(begin, record.toggle, back);
        const encounter = encounterOf(caseFile);
        const objectives = element('ul', 'vip-list');
        for (const objective of caseFile.objectives ?? []) objectives.append(element('li', '', objective.text));
        const present = caseFile.record.relatives.filter(relative => relative.present).map(relative => `${relative.name} (${relative.relation})`);
        scenario.append(title, element('p', 'vip-muted', settingLabels[options.setting]),
          element('p', '', caseFile.scenarioCard), element('h3', '', 'Your task'),
          element('p', '', caseFile.studentTask), element('p', 'vip-muted', encounter.context),
          ...(objectives.childElementCount ? [element('h3', '', 'Objectives'), objectives] : []),
          element('p', 'vip-muted', `Present: ${present.length ? present.join(', ') : 'No relatives'}`), actions, record.panel);
        form.hidden = true;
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

  function showEncounter(c: CaseFile, mode: AppMode, setting: Setting) {
    const hud = element('div', 'vip-hud');
    const identity = element('header', 'vip-panel vip-identity');
    identity.append(element('h1', '', c.patient.name), element('p', 'vip-muted', `${settingLabels[setting]} · ${mode === 'training' ? 'Training' : 'Test'}`));
    const left = element('div', 'vip-hud-left');
    const right = element('div', 'vip-hud-right');
    const bottom = element('div', 'vip-hud-bottom');
    const actions = element('div', 'vip-actions');
    const phaseLabel = element('p', 'vip-muted', 'Hallway');
    const timer = element('strong', 'vip-timer', '00:00 / 10:00');
    const actionBar = element('div', 'vip-action-bar');
    let currentPhase: string = 'hallway';
    let presentRelatives: string[] = [];
    let askedOut = new Set<string>();
    let seated = false;
    const limitSeconds = (encounterOf(c).timeLimitMin ?? 10) * 60;
    const startedAt = Date.now();
    const phaseNames: Record<string, string> = {
      outside_door: 'Corridor – outside the patient\'s room', waiting_patient: 'Clinic – the patient is waiting',
      hallway: 'Hallway', conversation: 'With the patient', aside: 'Side room', closing: 'Wrapping up', ended: 'Encounter ended',
    };
    const availableActions = () => {
      if (currentPhase === 'outside_door') return [['Knock', 'K', 'knock'], ['Enter', 'E', 'enter']];
      if (currentPhase === 'waiting_patient') return [['Call the patient in', 'E', 'call_in']];
      if (currentPhase === 'hallway') return [['Go somewhere private', 'P', 'move_somewhere_private'], ["Go to the patient's room", 'E', 'enter']];
      if (currentPhase === 'aside') return [['Back to the patient', 'B', 'return_to_room']];
      if (currentPhase === 'conversation' || currentPhase === 'closing') {
        const items: [string, string, string][] = [[seated ? 'Stand up' : 'Sit down', 'S', seated ? 'stand_up' : 'sit_down'], ['Disinfect hands', 'H', 'hand_hygiene']];
        if (presentRelatives.length) items.push(['Ask relative to step out', 'O', 'ask_relative_out']);
        if (askedOut.size) items.push(['Invite relative back', 'I', 'invite_relative_back']);
        if (presentRelatives.length) items.push(['Take relative aside', 'A', 'take_relative_aside']);
        return items;
      }
      return [];
    };
    const drawActions = () => {
      const title = phaseNames[currentPhase] ?? currentPhase;
      phaseLabel.textContent = currentPhase === 'aside' && presentRelatives[0]
        ? `Side room with ${c.record.relatives.find(r => r.id === presentRelatives[0])?.name ?? presentRelatives[0]}` : title;
      actionBar.replaceChildren(...availableActions().map(([label, key, action]) => button(`${label} [${key}]`, () => {
        if (action === 'sit_down') seated = true;
        if (action === 'stand_up') seated = false;
        if (action === 'ask_relative_out') presentRelatives.forEach(id => askedOut.add(id));
        if (action === 'invite_relative_back') askedOut.clear();
        bus.emit('student:action', { action: action as any });
        drawActions();
      })));
    };
    const keyMap: Record<string, string> = { k: 'knock', e: currentPhase === 'waiting_patient' ? 'call_in' : 'enter', p: 'move_somewhere_private', s: seated ? 'stand_up' : 'sit_down', h: 'hand_hygiene', o: 'ask_relative_out', i: 'invite_relative_back', a: 'take_relative_aside', b: 'return_to_room' };
    identity.append(phaseLabel, timer);
    left.append(identity);
    hud.append(left, right, bottom);
    const signal = show(hud);
    const record = recordPanel(c, signal);
    const end = button('End encounter', () => {
      end.disabled = true;
      record.close();
      if (!run(() => deps.onEnd(), 'Could not end the encounter.')) end.disabled = false;
    });
    actions.append(record.toggle, end);
    right.append(actions, record.panel);

    const transcript = element('details', 'vip-panel vip-transcript');
    const summary = element('summary', '', 'Transcript');
    const turns = element('ol', 'vip-turns');
    const empty = element('p', 'vip-muted', 'Conversation will appear here.');
    transcript.append(summary, empty, turns);
    transcript.addEventListener('toggle', () => {
      if (transcript.open) turns.scrollTop = turns.scrollHeight;
    });
    const form = element('form', 'vip-panel vip-text-form');
    const input = element('input');
    input.type = 'text';
    input.placeholder = 'Type a message to the patient';
    input.setAttribute('aria-label', 'Message to the patient');
    const send = element('button', 'vip-primary', 'Send');
    send.type = 'submit';
    form.append(input, send);
    form.addEventListener('submit', event => {
      event.preventDefault();
      const text = input.value.trim();
      if (text && run(() => deps.onStudentText(text), 'Could not send the message.')) input.value = '';
    });
    bottom.append(transcript, form);
    bottom.insertBefore(actionBar, transcript);
    const phaseToActions = (action: string) => {
      if (action === 'sit_down') seated = true;
      if (action === 'stand_up') seated = false;
      bus.emit('student:action', { action: action as any });
      drawActions();
    };
    drawActions();
    const timerId = window.setInterval(() => {
      const elapsed = Math.floor((Date.now() - startedAt) / 1000);
      timer.textContent = `${String(Math.floor(elapsed / 60)).padStart(2, '0')}:${String(elapsed % 60).padStart(2, '0')} / ${String(Math.floor(limitSeconds / 60)).padStart(2, '0')}:${String(limitSeconds % 60).padStart(2, '0')}`;
      timer.classList.toggle('vip-timer-warn', limitSeconds - elapsed <= 120);
    }, 1000);
    const subscriptions = [bus.on('encounter:phase', ({ phase, relativesPresent: relatives }) => {
      currentPhase = phase; presentRelatives = relatives;
      askedOut = new Set([...askedOut].filter(id => !relatives.includes(id)));
      drawActions();
    })];
    document.addEventListener('keydown', event => {
      if (event.defaultPrevented || event.repeat || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.target instanceof HTMLElement && (event.target.isContentEditable || event.target.closest('input, textarea, select'))) return;
      const action = keyMap[event.key.toLowerCase()];
      if (!action || !availableActions().some(([, key]) => key.toLowerCase() === event.key.toLowerCase())) return;
      event.preventDefault(); phaseToActions(action);
    }, { signal });

    subscriptions.push(bus.on('transcript', turn => {
      empty.hidden = true;
      const turnRow = element('li');
      if (turn.text.startsWith('[Event]') || turn.text.startsWith('[Director]')) return;
      const speaker = turn.speaker === 'student' ? 'You' : turn.speaker === 'patient' ? c.patient.name : turn.speaker === 'relative' ? (c.record.relatives.find(r => r.id === turn.who)?.name ?? turn.who ?? 'Relative') : 'System';
      turnRow.append(element('strong', '', speaker), element('p', '', turn.text));
      turns.append(turnRow);
      turns.scrollTop = turns.scrollHeight;
    }));

    let hintTimer = 0;
    let thoughtTimer = 0;
    if (mode === 'training') {
      const training = element('section', 'vip-panel vip-training');
      const trustHeader = element('div', 'vip-trust-header');
      const value = element('strong', '', `${Math.round(c.trust.start)} / 100`);
      const meter = element('meter');
      meter.min = 0;
      meter.max = 100;
      meter.value = c.trust.start;
      meter.setAttribute('aria-label', 'Patient trust');
      trustHeader.append(element('h2', '', 'Patient trust'), value);
      const facts = element('details', 'vip-facts');
      facts.open = true;
      const factsSummary = element('summary', '', 'Uncovered facts');
      const factList = element('ul', 'vip-list');
      const noFacts = element('p', 'vip-muted', 'No facts uncovered yet.');
      facts.append(factsSummary, noFacts, factList);
      training.append(trustHeader, meter, facts);
      const checklist = element('details', 'vip-objectives');
      const checklistTitle = element('summary', '', 'Objectives checklist');
      const objectiveRows = new Map<string, { node: HTMLLIElement; states: Map<string, boolean | null> }>();
      const objectiveList = element('ul', 'vip-list');
      for (const objective of c.objectives ?? []) {
        const row = element('li', '', `– ${objective.text}`);
        objectiveRows.set(objective.id, { node: row, states: new Map(objective.rubricIds.map(id => [id, null])) });
        objectiveList.append(row);
      }
      checklist.append(checklistTitle, objectiveList);
      training.append(checklist);

      const hint = element('p', 'vip-panel vip-hint');
      hint.hidden = true;
      hint.setAttribute('role', 'status');
      const thought = element('p', 'vip-panel vip-thought');
      thought.hidden = true;
      thought.setAttribute('role', 'status');
      left.append(training, hint, thought);
      const uncovered = new Set<string>();
      subscriptions.push(
        bus.on('trust:change', change => {
          meter.value = change.value;
          value.textContent = `${Math.round(change.value)} / 100`;
        }),
        bus.on('hint', message => {
          window.clearTimeout(hintTimer);
          hint.textContent = message.text;
          hint.dataset.kind = message.kind;
          hint.hidden = false;
          hintTimer = window.setTimeout(() => { hint.hidden = true; }, 5000);
        }),
        bus.on('patient:tool', call => {
          if (call.name === 'think') {
            window.clearTimeout(thoughtTimer);
            thought.textContent = `Patient thought — ${call.args.text}`;
            thought.hidden = false;
            thoughtTimer = window.setTimeout(() => { thought.hidden = true; }, 6000);
          } else if (call.name === 'reveal_fact') {
            const { factId } = call.args;
            const fact = c.facts.find(item => item.id === factId);
            if (!fact || uncovered.has(factId)) return;
            uncovered.add(factId);
            noFacts.hidden = true;
            factList.append(element('li', '', fact.text));
          }
        }),
        bus.on('rubric:update', result => {
          for (const objective of c.objectives ?? []) {
            if (!objective.rubricIds.includes(result.id)) continue;
            const row = objectiveRows.get(objective.id)!;
            row.states.set(result.id, result.met);
            const values = [...row.states.values()];
            row.node.textContent = `${values.every(value => value === true) ? '✓' : values.some(value => value === false) ? '✗' : '–'} ${objective.text}`;
          }
        }),
      );
    }

    let quizTimer = 0;
    let quiz: HTMLDialogElement | undefined;
    subscriptions.push(bus.on('quiz:open', ({ question, options }) => {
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
      window.clearTimeout(thoughtTimer);
      window.clearTimeout(quizTimer);
      window.clearInterval(timerId);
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
    showReport(report) { show(renderReport(report, () => showStart(lastHealth))); },
  };
}
