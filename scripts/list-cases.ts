import { readFile, readdir, writeFile } from 'node:fs/promises';
import { validateCase } from '../shared/caseValidate';
import type { CaseFile, CaseSource } from '../shared/types';

const casesDir = new URL('../cases/', import.meta.url);
const outputUrl = new URL('../docs/CASES.md', import.meta.url);

function cell(value: unknown): string {
  const text = typeof value === 'string' && value.trim() ? value.trim() : '—';
  return text.replaceAll('|', '\\|').replaceAll('\n', ' ');
}

function sourceLabel(source?: CaseSource): string {
  if (source?.kind === 'published_case_report') return source.id || 'published case report';
  if (source?.kind === 'synthetic_letter') return 'GraSCCo';
  if (source?.kind === 'authored') return 'team';
  return '—';
}

function sourceStory(source?: CaseSource): string {
  if (source?.kind === 'published_case_report') {
    return source.url ? `[${cell(source.id || source.title || 'published case report')}](${source.url})` : cell(source.id || source.title);
  }
  if (source?.kind === 'synthetic_letter') {
    return source.url ? `[GraSCCo](${source.url})` : 'GraSCCo synthetic letter';
  }
  return 'team-authored, to be reviewed by a clinician';
}

function row(c: CaseFile): string[] {
  const critical = c.facts.filter(fact => fact.critical).length;
  return [
    cell(c.id),
    `${cell(c.patient.name)}, ${cell(Number.isFinite(c.patient.age) ? c.patient.age : undefined)} / ${cell(c.patient.sex)}`,
    cell(c.setting),
    cell(c.diagnosis),
    cell(c.patient.personality),
    sourceLabel(c.source),
    String(c.facts.length),
    String(critical),
    String(c.sourceChunks?.length ?? 0),
  ];
}

const files = (await readdir(casesDir)).filter(name => name.endsWith('.json')).sort();
const cases: CaseFile[] = [];
for (const name of files) {
  const id = name.slice(0, -5);
  const parsed: unknown = JSON.parse(await readFile(new URL(encodeURIComponent(name), casesDir), 'utf8'));
  validateCase(parsed, id);
  cases.push(parsed);
}

const headers = ['ID', 'Patient', 'Setting', 'Diagnosis', 'Personality', 'Source', '#Facts', '#Critical facts', '#Source chunks'];
const lines = [
  '# Case gallery and provenance',
  '',
  'Each case is a validated patient in the app\'s own schema. Cases marked PMID were generated from a published, de-identified case report (PMC-Patients, CC BY-NC-SA 4.0); names, personality and dialogue are fictional, the medical facts follow the report. Team-authored cases are fictional and await clinician review.',
  '',
  `| ${headers.join(' | ')} |`,
  `| ${headers.map(() => '---').join(' | ')} |`,
  ...cases.map(c => `| ${row(c).join(' | ')} |`),
  '',
  ...cases.flatMap(c => [`- **${cell(c.id)}** — Story from: ${sourceStory(c.source)}`]),
  '',
  'Regenerate with: `npx tsx scripts/list-cases.ts`',
  '',
];

for (const c of cases) console.log(`| ${row(c).join(' | ')} |`);
await writeFile(outputUrl, lines.join('\n'), 'utf8');
