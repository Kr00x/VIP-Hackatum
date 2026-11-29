import type { Report } from '../../../shared/types';
import { NOTE_LABELS } from '../../../shared/note';
import { latencyLabel, latencyStats } from './voiceLatency';

export interface ReportContext {
  startedAt: number;
  expiredLimit?: string;
  voiceLatencyMs?: number[];
}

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
const rubricLabels: Record<(typeof rubricOrder)[number], string> = {
  preparation: 'Preparation',
  initiating: 'Opening the encounter',
  gathering: 'Gathering information',
  examination: 'Examination',
  explaining: 'Explanation and planning',
  bad_news: 'Breaking bad news (SPIKES)',
  relatives: 'Relatives and confidentiality',
  closing: 'Closing the encounter',
  nonverbal: 'Body language',
};

const sourceLabels: Record<string, string> = {
  cc: 'Calgary-Cambridge (Kurtz 2003)', spikes: 'SPIKES (Baile 2000)', nurse: 'NURSE (Back 2009)',
  'who-hh': 'WHO hand hygiene 2009', 'who-psol': 'WHO patient identification 2007',
  'gmc-conf': 'GMC confidentiality 2017', 'gmc-consent': 'GMC consent 2020', mbo: 'MBO-Ä §9',
  stgb203: 'StGB §203', fast: 'FAST (Harbison 2003)', nihss: 'NIHSS (Brott 1989)',
  'aha-stroke': 'AHA/ASA 2019', neighbour: 'Safety-netting (Neighbour 1987)',
  hall1995: 'Nonverbal (Hall 1995)', nklm: 'NKLM 2.0', hellomynameis: '#hellomynameis',
};

function sourceLabel(key: string): string {
  return sourceLabels[key] ?? key;
}

function details(title: string, ...content: Node[]): HTMLDetailsElement {
  const node = element('details', 'vip-panel vip-report-details');
  const body = element('div', 'vip-report-detail-body');
  body.append(...content);
  node.append(element('summary', '', title), body);
  return node;
}

function flagsBox(report: Report): HTMLElement {
  const box = element('section', 'vip-panel vip-report-flags');
  box.append(element('h2', '', 'Flags'));
  const labels = {
    confidentiality: 'Confidentiality',
    entry: 'Entry',
    safety: 'Safety',
    character_break: 'Patient model broke role',
  };
  for (const flag of report.flags ?? []) {
    const row = element('p', 'vip-flag vip-flag-' + flag.kind);
    row.append(element('strong', '', labels[flag.kind] + '. '), flag.detail);
    box.append(row);
  }
  if (!report.flags?.length) box.append(element('p', 'vip-muted', 'No flags recorded.'));
  return box;
}

function overallScore(report: Report): HTMLElement {
  const score = element('strong', 'vip-overall-score', report.score.total + ' / 100');
  const bars = element('div', 'vip-phase-scores');
  for (const { phase, score, max } of report.phaseScores ?? []) {
    const row = element('div', 'vip-phase-row');
    const label = element('span', '', rubricLabels[phase]);
    const value = element('span', 'vip-muted', max > 0 ? Number(score.toFixed(2)) + ' / ' + max : 'Not scored');
    row.append(label, value);
    if (max > 0) {
      const bar = element('progress', 'vip-phase-score');
      bar.max = max;
      bar.value = score;
      bar.setAttribute('aria-label', rubricLabels[phase]);
      row.append(bar);
    }
    bars.append(row);
  }
  const critical = report.rubric?.find(item => item.id === 'critical_facts');
  const description = element('p', 'vip-muted',
    'This formative practice feedback draws on published standards and is not a validated examination grade.');
  return section('Practice score', score, description,
    ...(critical?.credit !== undefined ? [element('p', '', critical.evidence?.split('. ')[0] ?? '')] : []), bars);
}

function standards(report: Report, startedAt: number): HTMLDetailsElement {
  const groups: HTMLElement[] = [];
  const usedSources = new Set<string>();
  for (const [met, title] of [[true, 'Met'], [false, 'Not met'], [null, 'Not applicable']] as const) {
    const items = report.rubric?.filter(item => item.met === met) ?? [];
    const group = element('section', 'vip-rubric-phase');
    const list = reportRows(items, 'No items in this group.', item => {
      const citations = item.source.split(',').map(key => key.trim()).filter(Boolean);
      citations.forEach(key => usedSources.add(key));
      const stamp = item.t === undefined ? '' : Math.max(0, (item.t - startedAt) / 1000).toFixed(1) + ' s · ';
      const points = item.credit === undefined ? '' : ' · Credit ' + Number((item.weight * item.credit).toFixed(2)) + '/' + item.weight;
      return [
        element('strong', '', item.label),
        element('span', 'vip-rubric-verdict', rubricLabels[item.phase] + ' · ' + item.standard + ' · Weight ' + item.weight + points),
        ...(citations.length ? [element('span', 'vip-source-tags', citations.map(sourceLabel).join(' · '))] : []),
        ...(item.evidence ? [element('p', 'vip-muted', stamp + item.evidence)] : []),
      ];
    });
    group.append(element('h3', '', title + ' (' + items.length + ')'), list);
    groups.push(group);
  }
  const sources = element('details', 'vip-sources');
  sources.append(element('summary', '', 'Sources'));
  const sourceList = element('ul', 'vip-list');
  [...usedSources].map(sourceLabel).forEach(label => sourceList.append(element('li', '', label)));
  sources.append(sourceList, element('p', 'vip-muted', 'Rubric informed by published teaching standards; see docs/STANDARDS.md.'));
  return details('Standards checklist', ...groups, sources);
}

// Clinical note (structured history from the conversation) checked against the case file.
function noteCheck(check: NonNullable<Report['noteCheck']>): HTMLDetailsElement {
  const captured = check.facts.filter(fact => fact.captured);
  const missed = check.facts.filter(fact => !fact.captured);
  return details(`Clinical note vs case file · ${check.coverage}% captured`,
    element('p', 'vip-muted', 'The note is written from what the patient and relatives said. Each case fact is checked against it.'),
    element('h3', '', `In the note (${captured.length})`),
    reportRows(captured, 'Nothing from the case file made it into the note.', fact => [
      element('strong', '', fact.text), element('span', 'vip-muted', NOTE_LABELS[fact.section]),
      ...(fact.line ? [element('p', '', 'Note: ' + fact.line)] : []),
    ]),
    element('h3', '', `Missing from the note (${missed.length})`),
    reportRows(missed, 'Every case fact is in the note.', fact => [
      element('strong', '', fact.text), element('span', 'vip-muted', NOTE_LABELS[fact.section]),
    ]),
    ...(check.unsupported.length ? [
      element('h3', '', `Not in the case file – check (${check.unsupported.length})`),
      reportRows(check.unsupported, '', item => [element('strong', '', item.line), element('span', 'vip-muted', NOTE_LABELS[item.section])]),
    ] : []),
  );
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

export function renderReport(report: Report, restart: () => void, context: ReportContext): HTMLElement {
  const page = element('main', 'vip-page');
  const content = element('div', 'vip-page-content vip-report');
  const header = element('header', 'vip-report-header');
  header.append(element('h1', '', 'Encounter report'), button('Restart', restart, 'vip-primary'));

  const feedback = element('div', 'vip-report-grid');
  feedback.append(
    section('What went well', textList(report.strengths.slice(0, 3), 'No strengths listed.')),
    section('Work on next', textList(report.improvements.slice(0, 3), 'No improvements listed.')),
  );

  const result = element('div', 'vip-report-grid');
  result.append(section('Diagnosis', element('p', 'vip-diagnosis', report.diagnosis)));
  const quiz = report.quiz;
  if (quiz) {
    result.append(section('Freeze-frame result',
      element('p', '', quiz.question),
      element('p', '', (quiz.isCorrect ? 'Correct' : 'Incorrect') + ' · Your answer — ' + quiz.chosen),
      ...(!quiz.isCorrect ? [element('p', '', 'Correct answer — ' + quiz.correct)] : []),
      element('p', 'vip-muted', quiz.explanation),
    ));
  }

  const facts = (uncovered: boolean) => reportRows(
    report.facts.filter(fact => fact.uncovered === uncovered),
    uncovered ? 'No facts uncovered.' : 'No facts missed.',
    fact => [
      element('strong', '', fact.text),
      ...(fact.critical ? [element('span', 'vip-muted', 'Critical')] : []),
      ...(fact.evidence ? [element('p', '', fact.evidence)] : []),
    ],
  );
  const cues = reportRows(report.cues, 'No cues assessed.', cue => [
    element('strong', '', cue.cue.replaceAll('_', ' ') + ' · ' + (cue.noticed ? 'Noticed' : 'Missed')),
    ...(cue.evidence ? [element('p', '', cue.evidence)] : []),
  ]);
  const review = element('div', 'vip-report-review');
  review.append(
    standards(report, context.startedAt),
    details('Facts uncovered and missed', element('h3', '', 'Uncovered'), facts(true), element('h3', '', 'Missed'), facts(false)),
    details('Patient cues', cues),
    ...(report.noteCheck ? [noteCheck(report.noteCheck)] : []),
    details('Patient trust', trustChart(report.trustCurve)),
  );
  if (report.thoughts?.length) {
    const thoughts = [...report.thoughts].sort((a, b) => a.t - b.t).map(thought => thought.text);
    review.append(details('What the patient was thinking', textList(thoughts, '')));
  }

  content.append(header);
  const times = latencyStats(context.voiceLatencyMs);
  if (times) content.append(element('p', 'vip-muted',
    `Voice response time · ${latencyLabel} · Median ${times.median} ms · 95th percentile ${times.p95} ms`));
  if (context.expiredLimit) content.append(element('p', '', 'Ended by the time limit (' + context.expiredLimit + ')'));
  if (report.generatedBy === 'heuristic')
    content.append(element('p', 'vip-muted', 'Model review unavailable – showing rule-based feedback'));
  content.append(overallScore(report), flagsBox(report), feedback, result, review);
  page.append(content);
  return page;
}
