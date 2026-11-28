import type { Report } from '../../../shared/types';

export function element<K extends keyof HTMLElementTagNameMap>(
  tag: K, className = '', text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function button(label: string, action: () => void, className = ''): HTMLButtonElement {
  const node = element('button', className, label);
  node.type = 'button';
  node.addEventListener('click', action);
  return node;
}

export function textList(items: string[], empty: string): HTMLElement {
  if (items.length === 0) return element('p', 'vip-muted', empty);
  const list = element('ul', 'vip-list');
  for (const item of items) list.append(element('li', '', item));
  return list;
}

function section(title: string, ...content: Node[]): HTMLElement {
  const node = element('section', 'vip-report-section');
  node.append(element('h2', '', title), ...content);
  return node;
}

const rubricOrder = ['preparation', 'initiating', 'gathering', 'examination', 'explaining', 'bad_news', 'relatives', 'closing', 'nonverbal'] as const;
const rubricLabels: Record<string, string> = { bad_news: 'Breaking bad news (SPIKES)', relatives: 'Relatives & confidentiality' };

function standards(report: Report): HTMLElement | undefined {
  if (!report.rubric) return;
  const content = element('div', 'vip-standards');
  if (report.flags?.length) {
    const flags = element('div', 'vip-report-flags');
    for (const flag of report.flags) {
      const label = flag.kind === 'confidentiality' ? 'Confidentiality' : flag.kind === 'entry' ? 'Entry' : flag.kind === 'safety' ? 'Safety' : 'System note – the patient model broke role';
      const row = element('p', `vip-flag vip-flag-${flag.kind}`, `${label}: ${flag.detail}`);
      flags.append(row);
    }
    content.append(flags);
  }
  const scores = new Map((report.phaseScores ?? []).map(score => [score.phase, score]));
  for (const phase of rubricOrder) {
    const items = report.rubric.filter(item => item.phase === phase);
    if (!items.length) continue;
    const group = element('section', 'vip-rubric-phase');
    const score = scores.get(phase);
    const heading = element('h3', '', rubricLabels[phase] ?? phase[0].toUpperCase() + phase.slice(1));
    if (score) {
      const bar = element('progress', 'vip-phase-score');
      bar.max = score.max || 1; bar.value = score.score; bar.title = `${score.score} / ${score.max} points`;
      heading.append(' ', bar, element('small', 'vip-muted', ` ${score.score}/${score.max}`));
    }
    const list = element('ul', 'vip-report-rows');
    for (const item of items) {
      const row = element('li', 'vip-rubric-row');
      row.title = item.evidence ?? 'No evidence recorded';
      const verdict = item.met === true ? '✓' : item.met === false ? '✗' : '–';
      row.append(element('strong', `vip-rubric-verdict ${item.met === false ? 'is-missed' : ''}`, verdict), element('span', '', item.label), element('small', 'vip-standard-tag', item.standard), element('small', 'vip-muted', `Weight ${item.weight}`));
      list.append(row);
    }
    group.append(heading, list); content.append(group);
  }
  return section('Standards checklist', content);
}

function reportRows<T>(items: T[], empty: string, render: (item: T) => Node[]): HTMLElement {
  if (items.length === 0) return element('p', 'vip-muted', empty);
  const list = element('ul', 'vip-report-rows');
  for (const item of items) {
    const row = element('li');
    row.append(...render(item));
    list.append(row);
  }
  return list;
}

function trustChart(points: Report['trustCurve']): HTMLElement {
  if (points.length === 0) return element('p', 'vip-muted', 'No trust readings recorded.');

  const sorted = [...points].sort((a, b) => a.t - b.t);
  const start = sorted[0];
  const end = sorted[sorted.length - 1];
  const ns = 'http://www.w3.org/2000/svg';
  const chart = document.createElementNS(ns, 'svg');
  chart.setAttribute('viewBox', '0 0 520 152');
  chart.setAttribute('role', 'img');
  chart.setAttribute('aria-label', `Patient trust, from ${start.value} to ${end.value} out of 100`);
  chart.classList.add('vip-trust-chart');

  for (const value of [100, 50, 0]) {
    const y = 12 + (100 - value) * 1.12;
    const guide = document.createElementNS(ns, 'line');
    guide.setAttribute('x1', '38');
    guide.setAttribute('x2', '508');
    guide.setAttribute('y1', String(y));
    guide.setAttribute('y2', String(y));
    const label = document.createElementNS(ns, 'text');
    label.setAttribute('x', '0');
    label.setAttribute('y', String(y + 4));
    label.textContent = String(value);
    chart.append(guide, label);
  }

  const span = end.t - start.t;
  const coordinates = sorted.map(({ t, value }, index) => ({
    x: 38 + 470 * (span > 0 ? (t - start.t) / span : index / Math.max(1, sorted.length - 1)),
    y: 12 + (100 - Math.min(100, Math.max(0, value))) * 1.12,
  }));
  const curve = document.createElementNS(ns, 'polyline');
  curve.setAttribute('points', coordinates.map(({ x, y }) => `${x},${y}`).join(' '));
  chart.append(curve);
  if (coordinates.length === 1) {
    const dot = document.createElementNS(ns, 'circle');
    dot.setAttribute('cx', String(coordinates[0].x));
    dot.setAttribute('cy', String(coordinates[0].y));
    dot.setAttribute('r', '4');
    chart.append(dot);
  }

  const figure = element('figure', 'vip-trust-figure');
  const caption = element('figcaption', 'vip-muted', `First reading ${start.value} / 100 · Last reading ${end.value} / 100`);
  figure.append(chart, caption);
  return figure;
}

export function renderReport(report: Report, restart: () => void): HTMLElement {
  const page = element('main', 'vip-page');
  const content = element('div', 'vip-page-content');
  const header = element('header', 'vip-page-header');
  header.append(
    element('h1', '', 'Encounter report'),
    element('p', 'vip-muted', `Case ${report.caseId} · ${report.generatedBy === 'llm' ? 'AI assessment' : 'Rule-based assessment'}`),
  );
  const scores = element('div', 'vip-scores');
  const labels = { total: 'Overall', history: 'History', nonverbal: 'Nonverbal', cues: 'Cues', empathy: 'Empathy' } as const;
  for (const key of ['total', 'history', 'nonverbal', 'cues', 'empathy'] as const) {
    const value = report.score[key];
    const item = element('div', 'vip-score');
    const ring = element('strong', 'vip-score-ring', String(value));
    ring.style.setProperty('--score', `${Math.min(100, Math.max(0, value))}%`);
    ring.setAttribute('aria-label', `${value} out of 100`);
    item.append(ring, element('span', '', labels[key]));
    scores.append(item);
  }

  const facts = (uncovered: boolean) => reportRows(
    report.facts.filter(fact => fact.uncovered === uncovered),
    uncovered ? 'No facts uncovered.' : 'No facts missed.',
    fact => [
      element('strong', '', fact.text),
      element('span', 'vip-muted', `${fact.id}${fact.critical ? ' · Critical' : ''}`),
      ...(fact.evidence ? [element('p', '', fact.evidence)] : []),
    ],
  );
  const cues = reportRows(report.cues, 'No cues assessed.', cue => [
    element('strong', '', `${cue.cue.replaceAll('_', ' ')} · ${cue.noticed ? 'Noticed' : 'Missed'}`),
    element('span', 'vip-muted', cue.id),
    ...(cue.evidence ? [element('p', '', cue.evidence)] : []),
  ]);
  const nonverbal = reportRows(report.nonverbal, 'No nonverbal behaviour assessed.', item => [
    element('strong', '', item.label),
    element('span', `vip-verdict vip-verdict-${item.verdict}`, item.verdict),
    element('p', '', item.detail),
  ]);
  const grid = element('div', 'vip-report-grid');
  grid.append(
    section('Facts uncovered', facts(true)), section('Facts missed', facts(false)),
    section('Patient cues', cues), section('Nonverbal behaviour', nonverbal),
    section('Patient trust', trustChart(report.trustCurve)),
    section('Strengths', textList(report.strengths, 'No strengths listed.')),
    section('Areas to improve', textList(report.improvements, 'No improvements listed.')),
  );
  const standardsSection = standards(report);
  if (standardsSection) grid.prepend(standardsSection);
  const quiz = report.quiz;
  if (quiz) {
    grid.append(section('Freeze-frame question',
      element('p', '', quiz.question),
      element('p', '', `Your answer (${quiz.isCorrect ? 'correct' : 'incorrect'}) — ${quiz.chosen}`),
      element('p', '', `Correct answer — ${quiz.correct}`),
      element('p', 'vip-muted', quiz.explanation),
    ));
  }
  content.append(header, scores, section('Diagnosis', element('p', 'vip-diagnosis', report.diagnosis)), grid,
    button('Restart', restart, 'vip-primary'));
  page.append(content);
  return page;
}
