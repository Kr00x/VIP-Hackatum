/// <reference types="vite/client" />

import { disclosureStyles, disclosureTopic, rung } from '../../../shared/disclosure';
import type { AppEvents, CaseFact, CaseFile, Mood, PatientState } from '../../../shared/types';
import { bus } from '../bus';
import { tuning } from '../game/tuning';
import { button, element } from './report';
import './logicLens.css';

type TrustChange = AppEvents['trust:change'];

const cautiousAt = 30; // shared/patientPrompt.ts, patientFeeling
const openAt = 70;
const recoveryMargin = 12; // game/index.ts, updateWithdrawal
const historyLimit = 24;
const feedLimit = 32;

function excerpt(text: string, limit = 122): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length <= limit ? clean : clean.slice(0, limit - 1).trimEnd() + '…';
}

function stance(trust: number): string {
  return trust < cautiousAt ? 'Guarded' : trust < openAt ? 'Cautious' : 'Open';
}

function moodLabel(mood: Mood): string {
  return mood === 'fear' ? 'anxious' : mood;
}

function questionsAbout(fact: CaseFact, state: PatientState): number {
  return state.probes && Object.hasOwn(state.probes, fact.id) ? state.probes[fact.id] : 0;
}

function deltaLabel(delta: number): string {
  return delta < 0 ? `−${Math.abs(delta)}` : `+${delta}`;
}

function describeTrigger(change: TrustChange): { title: string; reason: string } {
  switch (change.trigger?.kind) {
    case 'statement': return { title: `“${excerpt(change.trigger.text)}”`, reason: change.reason };
    case 'checklist': return { title: 'Checklist', reason: change.reason };
    case 'nonverbal': return { title: change.reason, reason: 'Nonverbal rule' };
    case 'interruption': return { title: change.reason, reason: 'Conversation timing' };
    default: return { title: 'Trust changed', reason: change.reason };
  }
}

function createLens(host: HTMLElement, c: CaseFile, initial: PatientState) {
  let state = initial;
  let pendingTrust: TrustChange | undefined;
  let pendingQuestion: string | undefined;
  const history = [initial.trust];
  const feed: HTMLLIElement[] = [];
  const styles = disclosureStyles(c);
  const groups = new Map<string, CaseFact[]>();
  const orderedFacts = [...c.facts].sort((a, b) => Number(a.disclose.type === 'on_ask') - Number(b.disclose.type === 'on_ask'));
  for (const fact of orderedFacts) {
    const topic = disclosureTopic(fact);
    const group = groups.get(topic);
    if (group) group.push(fact);
    else groups.set(topic, [fact]);
  }
  const withdrawalAt = c.outcome.withdrawsIfTrustBelow;

  const dock = element('div', 'vip-lens-dock');
  const toggle = button('Logic', () => setOpen(Boolean(panel.hidden)), 'vip-btn vip-lens-toggle');
  toggle.dataset.variant = 'quiet';
  toggle.append(element('kbd', 'vip-key vip-lens-key', 'L'));
  toggle.setAttribute('aria-label', 'Logic');
  toggle.setAttribute('aria-keyshortcuts', 'L');
  toggle.setAttribute('aria-controls', 'vip-lens-panel');
  toggle.setAttribute('aria-expanded', 'false');

  const panel = element('aside', 'vip-panel vip-lens-panel');
  panel.id = 'vip-lens-panel';
  panel.hidden = true;
  panel.tabIndex = 0;
  panel.setAttribute('aria-labelledby', 'vip-lens-title');
  const title = element('h2', 'vip-lens-title', 'Patient logic');
  title.id = 'vip-lens-title';
  const trust = element('section', 'vip-lens-trust');
  const trustHeading = element('div', 'vip-lens-heading');
  const score = element('strong', 'vip-lens-score');
  trustHeading.append(element('h3', '', 'Trust'), score);

  const chart = element('div', 'vip-lens-chart');
  chart.setAttribute('role', 'img');
  const samples = element('div', 'vip-lens-samples');
  chart.append(samples);
  for (const threshold of [cautiousAt, openAt, withdrawalAt]) {
    if (threshold === undefined) continue;
    const line = element('span', 'vip-lens-threshold');
    line.style.insetBlockEnd = `${threshold / tuning.trustMax * 100}%`;
    chart.append(line);
  }
  const thresholds = element('p', 'vip-lens-threshold-labels', [
    `Cautious ≥${cautiousAt}`, `Open ≥${openAt}`,
    withdrawalAt === undefined ? 'No withdrawal threshold'
      : `Withdraws <${withdrawalAt} · Recovers ≥${withdrawalAt + recoveryMargin}`,
  ].join(' · '));
  const status = element('p', 'vip-lens-status');
  trust.append(trustHeading, chart, thresholds, status);

  const decisions = element('section', 'vip-lens-decisions');
  const log = element('ol', 'vip-lens-feed');
  const empty = element('p', 'vip-lens-empty', 'Trust and disclosure changes will appear here.');
  decisions.append(element('h3', '', 'Live decisions'), empty, log);

  const access = element('section', 'vip-lens-access');
  const facts = element('div', 'vip-lens-facts');
  access.append(element('h3', '', 'Fact access'), facts);
  panel.append(title, trust, decisions, access);
  dock.append(toggle, panel);

  // Keep the overlay above the scene and below the room's top-right controls.
  const right = host.querySelector('.vip-hud-right');
  const actions = right?.querySelector('.vip-actions');
  if (actions) actions.after(dock);
  else (right ?? host).append(dock);

  function setOpen(open: boolean) {
    if (!open && panel.contains(document.activeElement)) toggle.focus();
    panel.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    if (open) render();
  }

  function render() {
    const mood = state.mood ?? c.patient.baselineMood;
    score.textContent = `${state.trust} / ${tuning.trustMax}`;
    status.textContent = `Mood · ${moodLabel(mood)}  /  ${stance(state.trust)}  /  ${state.withdrawn ? 'Withdrawn' : 'Engaged'}`;
    status.dataset.withdrawn = String(state.withdrawn);
    chart.setAttribute('aria-label', `Trust history, oldest first: ${history.join(', ')}`);
    samples.replaceChildren(...history.map(value => {
      const bar = element('span', 'vip-lens-sample');
      bar.style.blockSize = `${value / tuning.trustMax * 100}%`;
      bar.title = String(value);
      return bar;
    }));
    empty.hidden = feed.length !== 0;
    if (log.firstElementChild !== (feed[0] ?? null)) {
      log.replaceChildren(...feed);
      log.scrollTop = 0;
    }

    const allowed = new Set(state.allowedFactIds);
    facts.replaceChildren(...Array.from(groups, ([topic, entries]) => {
      const group = element('div', 'vip-lens-fact-group');
      const chips = element('ul', 'vip-lens-chips');
      for (const fact of entries) {
        const isAllowed = allowed.has(fact.id);
        const chip = element('li', 'vip-chip vip-lens-chip');
        chip.dataset.tone = isAllowed && !state.withdrawn ? 'good' : 'neutral';
        if (!isAllowed) {
          const gate = fact.disclose;
          chip.textContent = gate.type === 'trust' ? `Locked · trust ≥${gate.min}` : 'Locked · visitor must leave';
        } else if (state.withdrawn) {
          chip.textContent = 'Paused while withdrawn';
        } else {
          const probes = questionsAbout(fact, state);
          const style = styles.get(fact.id);
          const ladder = style === 'ladder' ? fact.ladder : undefined;
          const stage = rung(fact, probes, false);
          let content = fact.text;
          if (ladder && stage < ladder.length) content = ladder[stage]?.trim() || 'More specific follow-up needed';
          if (style === 'vague' && probes === 0) content = 'Vague until asked';
          chip.textContent = `Available · ${excerpt(content)}`;
        }
        chips.append(chip);
      }
      group.append(element('h4', '', topic.replace(/^your /, '').replace(/^./, letter => letter.toUpperCase())), chips);
      return group;
    }));
  }

  function appendDecision(title: string, delta: number, reason: string, outcomes: string[]) {
    const row = element('li', 'vip-lens-decision');
    const deltaNode = element('strong', 'vip-lens-delta', deltaLabel(delta));
    deltaNode.dataset.tone = delta > 0 ? 'good' : delta < 0 ? 'bad' : 'neutral';
    const effect = element('div', 'vip-lens-effect');
    effect.append('→ ', deltaNode, ` · ${reason}`);
    row.append(element('strong', 'vip-lens-trigger', title), effect);
    if (outcomes.length) row.append(element('p', 'vip-lens-outcome', `→ ${outcomes.join(' · ')}`));
    feed.unshift(row);
    if (feed.length > feedLimit) feed.pop();
  }

  function update(next: PatientState) {
    if (next.phase === 'ended') return;
    const previous = state;
    const change = pendingTrust?.value === next.trust && next.trust !== previous.trust ? pendingTrust : undefined;
    const question = pendingQuestion;
    pendingTrust = undefined;
    pendingQuestion = undefined;
    state = next;
    const before = new Set(previous.allowedFactIds);
    const after = new Set(next.allowedFactIds);
    const unlocked = new Set<string>();
    const locked = new Set<string>();
    const probed = new Set<string>();
    for (const [topic, entries] of groups) {
      for (const fact of entries) {
        const { id } = fact;
        if (after.has(id) && !before.has(id)) unlocked.add(topic);
        if (before.has(id) && !after.has(id)) locked.add(topic);
        if (!after.has(id) || next.withdrawn) continue;
        const previousCount = questionsAbout(fact, previous);
        const nextCount = questionsAbout(fact, next);
        const style = styles.get(id);
        if ((style === 'vague' && previousCount === 0 && nextCount > 0) ||
            (style === 'ladder' && rung(fact, previousCount, false) < rung(fact, nextCount, false))) probed.add(topic);
      }
    }
    const outcomes: string[] = [];
    if (unlocked.size) {
      outcomes.push(`unlocked: ${[...unlocked].join(', ')}`);
      if (next.withdrawn) outcomes.push('Sharing paused while withdrawn');
    }
    if (locked.size) outcomes.push(`locked: ${[...locked].join(', ')}`);
    if (probed.size) outcomes.push(`follow-up: ${[...probed].join(', ')}`);
    if (stance(previous.trust) !== stance(next.trust)) outcomes.push(stance(next.trust));
    if (previous.withdrawn !== next.withdrawn) outcomes.push(next.withdrawn ? 'Patient withdrew' : 'Patient re-engaged');
    if ((previous.mood ?? c.patient.baselineMood) !== (next.mood ?? c.patient.baselineMood)) {
      outcomes.push(`Mood: ${moodLabel(next.mood ?? c.patient.baselineMood)}`);
    }

    if (next.trust !== previous.trust) {
      history.push(next.trust);
      if (history.length > historyLimit) history.shift();
    }
    if (change) {
      const trigger = describeTrigger(change);
      appendDecision(trigger.title, change.delta, trigger.reason, outcomes);
    } else if (outcomes.length) {
      const title = question && probed.size ? `“${excerpt(question)}”`
        : unlocked.size ? 'No visitor is present'
        : locked.size ? 'A visitor is present'
        : 'Patient state changed';
      appendDecision(title, 0, 'Trust unchanged', outcomes);
    }
    if (!panel.hidden) render();
  }

  function handleShortcut(event: KeyboardEvent) {
    if (event.key.toLowerCase() !== 'l' || event.defaultPrevented || event.repeat || event.isComposing ||
        event.ctrlKey || event.metaKey || event.altKey || document.querySelector('dialog[open]')) return;
    if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return;
    event.preventDefault();
    setOpen(Boolean(panel.hidden));
  }

  return {
    dock,
    handleShortcut,
    update,
    onTrust(change: TrustChange) { pendingTrust = change; },
    onQuestion(text: string) { pendingQuestion = text; },
  };
}

export function mountLogicLens(host: HTMLElement): void {
  let lens: ReturnType<typeof createLens> | undefined;
  const reset = () => {
    lens?.dock.remove();
    lens = undefined;
  };
  bus.on('logic:start', ({ caseFile, state }) => {
    reset();
    lens = createLens(host, caseFile, state);
  });
  bus.on('session:start', ({ mode }) => { if (mode === 'test') reset(); });
  bus.on('session:end', reset);
  bus.on('trust:change', change => lens?.onTrust(change));
  bus.on('logic:question', ({ text }) => lens?.onQuestion(text));
  bus.on('patient:state', state => lens?.update(state));
  document.addEventListener('keydown', event => lens?.handleShortcut(event));
}
